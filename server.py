from datetime import datetime, timedelta, timezone
import secrets
import sqlite3

import requests
from flask import Flask, g, jsonify, request
from flask_cors import CORS
from werkzeug.security import check_password_hash, generate_password_hash

app = Flask(__name__)
CORS(app)

API_URL = "https://ollamafreeapi.onrender.com/api/chat"
DEFAULT_MODEL = "llama3.2"
SYSTEM_PROMPT = (
    "You are Wan Shi Tong, the keeper of the library, who knows ten thousand "
    "things. Answer in detail and wisely."
)
DB_PATH = "app.db"
TOKEN_TTL_DAYS = 30


def get_db():
    if "db" not in g:
        g.db = sqlite3.connect(DB_PATH)
        g.db.row_factory = sqlite3.Row
    return g.db


@app.teardown_appcontext
def close_db(_error):
    db = g.pop("db", None)
    if db is not None:
        db.close()


def now_iso():
    return datetime.now(timezone.utc).isoformat()


def init_db():
    db = sqlite3.connect(DB_PATH)
    db.executescript(
        """
        CREATE TABLE IF NOT EXISTS users (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            username TEXT NOT NULL UNIQUE,
            password_hash TEXT NOT NULL,
            created_at TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS tokens (
            token TEXT PRIMARY KEY,
            user_id INTEGER NOT NULL,
            expires_at TEXT NOT NULL,
            created_at TEXT NOT NULL,
            FOREIGN KEY(user_id) REFERENCES users(id) ON DELETE CASCADE
        );

        CREATE TABLE IF NOT EXISTS chats (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            user_id INTEGER NOT NULL,
            title TEXT NOT NULL,
            created_at TEXT NOT NULL,
            updated_at TEXT NOT NULL,
            FOREIGN KEY(user_id) REFERENCES users(id) ON DELETE CASCADE
        );

        CREATE TABLE IF NOT EXISTS messages (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            chat_id INTEGER NOT NULL,
            role TEXT NOT NULL,
            content TEXT NOT NULL,
            created_at TEXT NOT NULL,
            FOREIGN KEY(chat_id) REFERENCES chats(id) ON DELETE CASCADE
        );
        """
    )
    db.commit()
    db.close()


def parse_auth_user():
    auth_header = request.headers.get("Authorization", "")
    if not auth_header.startswith("Bearer "):
        return None

    token = auth_header.replace("Bearer ", "", 1).strip()
    if not token:
        return None

    db = get_db()
    token_row = db.execute(
        "SELECT token, user_id, expires_at FROM tokens WHERE token = ?", (token,)
    ).fetchone()
    if not token_row:
        return None

    expires_at = datetime.fromisoformat(token_row["expires_at"])
    if expires_at < datetime.now(timezone.utc):
        db.execute("DELETE FROM tokens WHERE token = ?", (token,))
        db.commit()
        return None

    user = db.execute(
        "SELECT id, username FROM users WHERE id = ?", (token_row["user_id"],)
    ).fetchone()
    if not user:
        return None
    return {"id": user["id"], "username": user["username"], "token": token}


def require_user():
    user = parse_auth_user()
    if not user:
        return None, (jsonify({"error": "Unauthorized"}), 401)
    return user, None


def create_token(user_id):
    token = secrets.token_urlsafe(32)
    expires_at = (datetime.now(timezone.utc) + timedelta(days=TOKEN_TTL_DAYS)).isoformat()
    db = get_db()
    db.execute(
        "INSERT INTO tokens(token, user_id, expires_at, created_at) VALUES(?, ?, ?, ?)",
        (token, user_id, expires_at, now_iso()),
    )
    db.commit()
    return token


def create_chat_if_needed(user_id, message, chat_id=None):
    db = get_db()
    if chat_id:
        chat = db.execute(
            "SELECT id, user_id FROM chats WHERE id = ? AND user_id = ?",
            (chat_id, user_id),
        ).fetchone()
        if chat:
            return chat["id"]

    title = message.strip()[:30] or "New Chat"
    if len(message.strip()) > 30:
        title += "..."

    db.execute(
        "INSERT INTO chats(user_id, title, created_at, updated_at) VALUES(?, ?, ?, ?)",
        (user_id, title, now_iso(), now_iso()),
    )
    db.commit()
    return db.execute("SELECT last_insert_rowid() AS id").fetchone()["id"]


def fetch_chat_history(chat_id):
    db = get_db()
    rows = db.execute(
        "SELECT role, content FROM messages WHERE chat_id = ? ORDER BY id ASC",
        (chat_id,),
    ).fetchall()
    return [{"role": row["role"], "content": row["content"]} for row in rows]


def save_message(chat_id, role, content):
    db = get_db()
    db.execute(
        "INSERT INTO messages(chat_id, role, content, created_at) VALUES(?, ?, ?, ?)",
        (chat_id, role, content, now_iso()),
    )
    db.execute("UPDATE chats SET updated_at = ? WHERE id = ?", (now_iso(), chat_id))
    db.commit()


@app.route("/api/register", methods=["POST"])
def register():
    data = request.get_json(silent=True) or {}
    username = (data.get("username") or "").strip().lower()
    password = (data.get("password") or "").strip()

    if len(username) < 3:
        return jsonify({"error": "Username must be at least 3 characters"}), 400
    if len(password) < 6:
        return jsonify({"error": "Password must be at least 6 characters"}), 400

    db = get_db()
    existing = db.execute("SELECT id FROM users WHERE username = ?", (username,)).fetchone()
    if existing:
        return jsonify({"error": "Username already exists"}), 409

    db.execute(
        "INSERT INTO users(username, password_hash, created_at) VALUES(?, ?, ?)",
        (username, generate_password_hash(password), now_iso()),
    )
    db.commit()
    user_id = db.execute("SELECT id FROM users WHERE username = ?", (username,)).fetchone()[
        "id"
    ]
    token = create_token(user_id)
    return jsonify({"token": token, "user": {"id": user_id, "username": username}})


@app.route("/api/login", methods=["POST"])
def login():
    data = request.get_json(silent=True) or {}
    username = (data.get("username") or "").strip().lower()
    password = (data.get("password") or "").strip()

    db = get_db()
    user = db.execute(
        "SELECT id, username, password_hash FROM users WHERE username = ?", (username,)
    ).fetchone()
    if not user or not check_password_hash(user["password_hash"], password):
        return jsonify({"error": "Invalid username or password"}), 401

    token = create_token(user["id"])
    return jsonify({"token": token, "user": {"id": user["id"], "username": user["username"]}})


@app.route("/api/me", methods=["GET"])
def me():
    user = parse_auth_user()
    if not user:
        return jsonify({"user": None}), 200
    return jsonify({"user": {"id": user["id"], "username": user["username"]}})


@app.route("/api/logout", methods=["POST"])
def logout():
    user = parse_auth_user()
    if not user:
        return jsonify({"ok": True})

    db = get_db()
    db.execute("DELETE FROM tokens WHERE token = ?", (user["token"],))
    db.commit()
    return jsonify({"ok": True})


@app.route("/api/chats", methods=["GET"])
def list_chats():
    user, error = require_user()
    if error:
        return error

    db = get_db()
    chats = db.execute(
        """
        SELECT id, title, created_at, updated_at
        FROM chats
        WHERE user_id = ?
        ORDER BY updated_at DESC
        """,
        (user["id"],),
    ).fetchall()
    return jsonify(
        {
            "chats": [
                {
                    "id": row["id"],
                    "title": row["title"],
                    "created_at": row["created_at"],
                    "updated_at": row["updated_at"],
                }
                for row in chats
            ]
        }
    )


@app.route("/api/chats/<int:chat_id>/messages", methods=["GET"])
def chat_messages(chat_id):
    user, error = require_user()
    if error:
        return error

    db = get_db()
    chat = db.execute(
        "SELECT id FROM chats WHERE id = ? AND user_id = ?", (chat_id, user["id"])
    ).fetchone()
    if not chat:
        return jsonify({"error": "Chat not found"}), 404
    return jsonify({"messages": fetch_chat_history(chat_id)})


@app.route("/api/chats", methods=["DELETE"])
def clear_chats():
    user, error = require_user()
    if error:
        return error
    db = get_db()
    db.execute("DELETE FROM chats WHERE user_id = ?", (user["id"],))
    db.commit()
    return jsonify({"ok": True})


@app.route("/api/chat", methods=["POST"])
def chat():
    user, error = require_user()
    if error:
        return error

    data = request.get_json(silent=True) or {}
    user_message = (data.get("message") or "").strip()
    if not user_message:
        return jsonify({"error": "Message is required"}), 400

    model = (data.get("model") or DEFAULT_MODEL).strip()
    chat_id = data.get("chat_id")

    try:
        chat_id = create_chat_if_needed(user["id"], user_message, chat_id=chat_id)
        history = fetch_chat_history(chat_id)

        payload = {
            "model": model,
            "messages": [
                {"role": "system", "content": SYSTEM_PROMPT},
                *history,
                {"role": "user", "content": user_message},
            ],
            "stream": False,
            "temperature": 0.7,
        }

        save_message(chat_id, "user", user_message)

        response = requests.post(API_URL, json=payload, timeout=90)
        response.raise_for_status()
        result = response.json()
        bot_reply = result.get("message", {}).get("content", "No response")
        save_message(chat_id, "assistant", bot_reply)

        return jsonify({"reply": bot_reply, "chat_id": chat_id})
    except requests.RequestException:
        fallback_reply = (
            "Внешний AI-сервис сейчас недоступен. Попробуй снова через минуту "
            "или смени модель внизу чата."
        )
        save_message(chat_id, "assistant", fallback_reply)
        return jsonify({"reply": fallback_reply, "chat_id": chat_id}), 200
    except Exception as error:
        return jsonify({"error": str(error)}), 500


if __name__ == "__main__":
    init_db()
    print("Wan Shi Tong Backend running on http://127.0.0.1:5000")
    app.run(port=5000, debug=True)