// TechShelf back-end API (Milestone 2)
// Runs on the BE VM at 10.0.0.20:4000. Only the FE VM should reach it.
const express = require("express");
const mysql = require("mysql2/promise");
const crypto = require("crypto");
const { promisify } = require("util");

const scrypt = promisify(crypto.scrypt);
const app = express();

// Connection pool to MySQL on the DB VM. Settings come from the .env file,
// so the database password is never written in the code or in GitHub.
const pool = mysql.createPool({
  host: process.env.DB_HOST,
  user: process.env.DB_USER,
  password: process.env.DB_PASSWORD,
  database: process.env.DB_NAME,
  connectionLimit: 5,
});

// Log every request with a timestamp. The body is never logged, so passwords stay out of the logs.
app.use((req, res, next) => {
  res.on("finish", () => {
    console.log(`[${new Date().toISOString()}] ${req.ip} ${req.method} ${req.originalUrl} -> ${res.statusCode}`);
  });
  next();
});

// Read JSON request bodies (comes after the logger so every request is logged)
app.use(express.json());

// Password hashing with Node's built-in crypto module (scrypt).
// A random salt makes two identical passwords produce different hashes.
async function hashPassword(password) {
  const salt = crypto.randomBytes(16);
  const hash = await scrypt(password, salt, 64);
  return `${salt.toString("hex")}:${hash.toString("hex")}`;
}

async function verifyPassword(password, stored) {
  const [saltHex, hashHex] = stored.split(":");
  const hash = await scrypt(password, Buffer.from(saltHex, "hex"), 64);
  return crypto.timingSafeEqual(hash, Buffer.from(hashHex, "hex"));
}

// Server-side validation rules
const USERNAME_RE = /^[a-zA-Z0-9_]{3,50}$/;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

// ---------- MFA (authenticator app codes, TOTP) ----------
// The server and the phone app share a secret key. Every 30 seconds both of them
// turn (secret + current time) into a 6-digit code. If the codes match, the user has the phone.

// Turn the secret into Base32 letters (A-Z, 2-7), the format authenticator apps expect
function toBase32(buffer) {
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
  let bits = "";
  for (const byte of buffer) bits += byte.toString(2).padStart(8, "0");
  let out = "";
  for (let i = 0; i < bits.length; i += 5) out += alphabet[parseInt(bits.slice(i, i + 5).padEnd(5, "0"), 2)];
  return out;
}

// The 6-digit code for one 30-second time step (the standard TOTP formula, RFC 6238)
function totpCode(secretHex, step) {
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(step));
  const hmac = crypto.createHmac("sha1", Buffer.from(secretHex, "hex")).update(counter).digest();
  const offset = hmac[hmac.length - 1] & 0x0f;
  const number = hmac.readUInt32BE(offset) & 0x7fffffff;
  return String(number % 1000000).padStart(6, "0");
}

// Accept the code for now, 30 seconds ago, or 30 seconds ahead (small clock differences)
function verifyTotp(secretHex, code) {
  if (typeof code !== "string" || !/^\d{6}$/.test(code)) return false;
  const step = Math.floor(Date.now() / 1000 / 30);
  return [-1, 0, 1].some((w) => totpCode(secretHex, step + w) === code);
}
// ---------- Sessions ----------
// After login the server creates a random session ID, saves it in the sessions table,
// and gives it to the browser in a cookie. Each later request sends the cookie back,
// and the server looks the ID up to know who is logged in.
const SESSION_HOURS = 8;

function getSessionId(req) {
  const cookies = req.headers.cookie || "";
  const match = cookies.match(/(?:^|;\s*)sid=([a-f0-9]{64})/);
  return match ? match[1] : null;
}

// Middleware: only lets the request through if the session cookie is valid
async function requireLogin(req, res, next) {
  const sid = getSessionId(req);
  if (!sid) return res.status(401).json({ error: "Please log in." });
  try {
    const [rows] = await pool.execute(
      `SELECT u.id, u.username, u.full_name, u.role, u.mfa_enabled
         FROM sessions s JOIN users u ON u.id = s.user_id
        WHERE s.id = ? AND s.expires_at > NOW()`,
      [sid]
    );
    if (!rows[0]) return res.status(401).json({ error: "Session expired. Please log in again." });
    req.user = rows[0]; // the logged-in user, available to every route after this
    next();
  } catch (err) {
    console.error(err.code, err.message);
    res.status(500).json({ error: "Server error." });
  }
}
// Middleware: only lets admins through. Always used after requireLogin.
function requireAdmin(req, res, next) {
  if (req.user.role !== "admin") return res.status(403).json({ error: "Admins only." });
  next();
}
app.post("/api/register", async (req, res) => {
  const { fullname, email, username, password } = req.body || {};

  if (typeof fullname !== "string" || !fullname.trim() || fullname.length > 100)
    return res.status(400).json({ error: "Full name is required (max 100 characters)." });
  if (typeof email !== "string" || !EMAIL_RE.test(email) || email.length > 255)
    return res.status(400).json({ error: "Enter a valid email address." });
  if (typeof username !== "string" || !USERNAME_RE.test(username))
    return res.status(400).json({ error: "Username must be 3-50 letters, numbers or underscores." });
  if (typeof password !== "string" || password.length < 8)
    return res.status(400).json({ error: "Password must be at least 8 characters." });

  try {
    const passwordHash = await hashPassword(password);
    // Parameterized query: the ? placeholders keep user input as data, never as SQL (blocks SQL injection)
    await pool.execute(
      "INSERT INTO users (full_name, email, username, password_hash) VALUES (?, ?, ?, ?)",
      [fullname.trim(), email.toLowerCase(), username, passwordHash]
    );
    res.status(201).json({ message: "Account created." });
  } catch (err) {
    if (err.code === "ER_DUP_ENTRY")
      return res.status(409).json({ error: "That email or username is already taken." });
    console.error(err.code, err.message);
    res.status(500).json({ error: "Server error." });
  }
});

app.post("/api/login", async (req, res) => {
  const { identifier, password, code } = req.body || {};

  if (typeof identifier !== "string" || typeof password !== "string" || !identifier || !password)
    return res.status(400).json({ error: "Username/email and password are required." });

  try {
    const [rows] = await pool.execute(
      "SELECT id, username, role, password_hash, mfa_enabled, totp_secret FROM users WHERE username = ? OR email = ? LIMIT 1",
      [identifier, identifier.toLowerCase()]
    );
    const user = rows[0];
    // Same message whether the user doesn't exist or the password is wrong,
    // so an attacker can't tell which usernames exist.
    if (!user || !(await verifyPassword(password, user.password_hash)))
      return res.status(401).json({ error: "Invalid username/email or password." });

    // MFA: if this user turned it on, the password alone is not enough
    if (user.mfa_enabled) {
      if (!code)
        return res.status(401).json({ mfaRequired: true, error: "Enter the 6-digit code from your authenticator app." });
      if (!verifyTotp(user.totp_secret, code))
        return res.status(401).json({ mfaRequired: true, error: "Wrong code. Try again." });
    }

    // Password (and code, if MFA is on) are correct: create the session
    const sid = crypto.randomBytes(32).toString("hex"); // 64 random hex characters
    await pool.execute(
      `INSERT INTO sessions (id, user_id, expires_at) VALUES (?, ?, NOW() + INTERVAL ${SESSION_HOURS} HOUR)`,
      [sid, user.id]
    );
    // HttpOnly: page scripts can't read the cookie. SameSite=Strict: other sites can't send it.
    res.setHeader("Set-Cookie", `sid=${sid}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${SESSION_HOURS * 3600}`);
    res.json({ message: "Login successful.", user: { id: user.id, username: user.username, role: user.role } });
  } catch (err) {
    console.error(err.code, err.message);
    res.status(500).json({ error: "Server error." });
  }
});

// Who is logged in?
app.get("/api/me", requireLogin, (req, res) => {
  res.json({ user: req.user });
});

// Log out: delete the session so the cookie stops working
app.post("/api/logout", async (req, res) => {
  const sid = getSessionId(req);
  try {
    if (sid) await pool.execute("DELETE FROM sessions WHERE id = ?", [sid]);
    res.setHeader("Set-Cookie", "sid=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0");
    res.json({ message: "Logged out." });
  } catch (err) {
    console.error(err.code, err.message);
    res.status(500).json({ error: "Server error." });
  }
});
// ---------- MFA setup (Profile page) ----------

// Step 1: make a new secret key for this user and show it once, so they can add it to their app.
// MFA is NOT on yet; it only turns on after they prove the app works (step 2).
app.post("/api/mfa/setup", requireLogin, async (req, res) => {
  if (req.user.mfa_enabled) return res.status(409).json({ error: "MFA is already on." });
  try {
    const secret = crypto.randomBytes(20); // 160-bit random secret
    await pool.execute("UPDATE users SET totp_secret = ? WHERE id = ?", [secret.toString("hex"), req.user.id]);
    res.json({ secret: toBase32(secret) });
  } catch (err) {
    console.error(err.code, err.message);
    res.status(500).json({ error: "Server error." });
  }
});

// Step 2: the user types the code their app shows. If it matches, MFA turns on.
app.post("/api/mfa/enable", requireLogin, async (req, res) => {
  const { code } = req.body || {};
  try {
    const [rows] = await pool.execute("SELECT totp_secret FROM users WHERE id = ?", [req.user.id]);
    if (!rows[0] || !rows[0].totp_secret) return res.status(400).json({ error: "Start setup first." });
    if (!verifyTotp(rows[0].totp_secret, code)) return res.status(400).json({ error: "Wrong code. Try again." });
    await pool.execute("UPDATE users SET mfa_enabled = TRUE WHERE id = ?", [req.user.id]);
    res.json({ message: "MFA is on. You'll need a code every time you log in." });
  } catch (err) {
    console.error(err.code, err.message);
    res.status(500).json({ error: "Server error." });
  }
});
// ---------- Devices ----------
const DEVICE_TYPES = ["laptop", "phone", "tablet", "monitor", "accessory"];

// Search devices by name or serial number, optionally filtered by type. Logged-in users only.
app.get("/api/devices", requireLogin, async (req, res) => {
  const search = typeof req.query.search === "string" ? req.query.search.trim().slice(0, 50) : "";
  const type = typeof req.query.type === "string" ? req.query.type : "";
  if (type && !DEVICE_TYPES.includes(type)) return res.status(400).json({ error: "Unknown device type." });

  try {
    // Parameterized query again: the search text is data, never part of the SQL
    const [rows] = await pool.execute(
      `SELECT d.id, d.name, d.type, d.serial_number,
              CASE WHEN d.is_locked THEN 'Locked'
                   WHEN d.assigned_to IS NULL THEN 'Available'
                   ELSE 'Checked out' END AS status,
              (d.assigned_to = ?) AS mine,
              u.username AS assigned_username
         FROM devices d
         LEFT JOIN users u ON u.id = d.assigned_to
        WHERE (d.name LIKE ? OR d.serial_number LIKE ?)
          AND (? = '' OR d.type = ?)
        ORDER BY d.name, d.serial_number`,
      [req.user.id, `%${search}%`, `%${search}%`, type, type]
    );
    const isAdmin = req.user.role === "admin";
    const devices = rows.map((d) => ({
      ...d,
      mine: d.mine === 1,
      // Only admins are told WHO has each device
      assigned_username: isAdmin ? d.assigned_username : undefined,
    }));
    res.json({ devices, isAdmin });
  } catch (err) {
    console.error(err.code, err.message);
    res.status(500).json({ error: "Server error." });
  }
});// ---------- Checkout and return ----------

// Turn the :id in the URL into a whole number, or null if it isn't one
function deviceId(req) {
  const id = Number(req.params.id);
  return Number.isInteger(id) && id > 0 ? id : null;
}

// Check out a device: only works if nobody has it and it isn't locked
app.post("/api/devices/:id/checkout", requireLogin, async (req, res) => {
  const id = deviceId(req);
  if (!id) return res.status(400).json({ error: "Invalid device." });

  try {
    // One statement does the check AND the change together,
    // so two people can never check out the same device at the same moment
    const [result] = await pool.execute(
      "UPDATE devices SET assigned_to = ? WHERE id = ? AND assigned_to IS NULL AND is_locked = FALSE",
      [req.user.id, id]
    );
    if (result.affectedRows === 1) return res.json({ message: "Device checked out to you." });

    // Nothing changed, so find out why
    const [rows] = await pool.execute("SELECT assigned_to, is_locked FROM devices WHERE id = ?", [id]);
    if (!rows[0]) return res.status(404).json({ error: "Device not found." });
    if (rows[0].is_locked) return res.status(409).json({ error: "This device is locked." });
    return res.status(409).json({ error: "This device is already checked out." });
  } catch (err) {
    console.error(err.code, err.message);
    res.status(500).json({ error: "Server error." });
  }
});

// Return a device: only the person who has it can return it, and not while it's locked
app.post("/api/devices/:id/return", requireLogin, async (req, res) => {
  const id = deviceId(req);
  if (!id) return res.status(400).json({ error: "Invalid device." });

  try {
    const [result] = await pool.execute(
      "UPDATE devices SET assigned_to = NULL WHERE id = ? AND assigned_to = ? AND is_locked = FALSE",
      [id, req.user.id]
    );
    if (result.affectedRows === 1) return res.json({ message: "Device returned." });

    const [rows] = await pool.execute("SELECT assigned_to, is_locked FROM devices WHERE id = ?", [id]);
    if (!rows[0]) return res.status(404).json({ error: "Device not found." });
    if (rows[0].is_locked) return res.status(409).json({ error: "This device is locked." });
    return res.status(403).json({ error: "You can only return devices checked out to you." });
  } catch (err) {
    console.error(err.code, err.message);
    res.status(500).json({ error: "Server error." });
  }
});

// The logged-in user's own devices (for the Profile page)
app.get("/api/my-devices", requireLogin, async (req, res) => {
  try {
    const [rows] = await pool.execute(
      `SELECT id, name, type, serial_number,
              CASE WHEN is_locked THEN 'Locked' ELSE 'Checked out' END AS status
         FROM devices
        WHERE assigned_to = ?
        ORDER BY name, serial_number`,
      [req.user.id]
    );
    res.json({ devices: rows });
  } catch (err) {
    console.error(err.code, err.message);
    res.status(500).json({ error: "Server error." });
  }
});
// ---------- Admin: manage every device ----------

// Remote lock: nobody can check out or return the device until an admin unlocks it,
// including the person who has it
app.post("/api/admin/devices/:id/lock", requireLogin, requireAdmin, async (req, res) => {
  await setLock(req, res, true);
});

app.post("/api/admin/devices/:id/unlock", requireLogin, requireAdmin, async (req, res) => {
  await setLock(req, res, false);
});

async function setLock(req, res, locked) {
  const id = deviceId(req);
  if (!id) return res.status(400).json({ error: "Invalid device." });
  try {
    const [result] = await pool.execute("UPDATE devices SET is_locked = ? WHERE id = ?", [locked, id]);
    if (result.affectedRows === 0) return res.status(404).json({ error: "Device not found." });
    res.json({ message: locked ? "Device locked." : "Device unlocked." });
  } catch (err) {
    console.error(err.code, err.message);
    res.status(500).json({ error: "Server error." });
  }
}

// Admin can take any device back from whoever has it
app.post("/api/admin/devices/:id/return", requireLogin, requireAdmin, async (req, res) => {
  const id = deviceId(req);
  if (!id) return res.status(400).json({ error: "Invalid device." });
  try {
    const [result] = await pool.execute("UPDATE devices SET assigned_to = NULL WHERE id = ?", [id]);
    if (result.affectedRows === 0) return res.status(404).json({ error: "Device not found." });
    res.json({ message: "Device returned by admin." });
  } catch (err) {
    console.error(err.code, err.message);
    res.status(500).json({ error: "Server error." });
  }
});
app.use((req, res) => res.status(404).json({ error: "Not found." }));

// Error handler: return a short JSON error instead of a stack trace,
// and never log the request body (it could contain a password).
app.use((err, req, res, next) => {
  if (err.type === "entity.parse.failed")
    return res.status(400).json({ error: "Invalid JSON." });
  console.error(err.message);
  res.status(500).json({ error: "Server error." });
});

const PORT = process.env.PORT || 4000;
const HOST = process.env.HOST || "10.0.0.20";
app.listen(PORT, HOST, (err) => {
  // Express 5 passes startup errors here. If the address isn't ready yet (e.g. during boot),
  // exit with an error code so systemd restarts the service a few seconds later.
  if (err) {
    console.error(`Could not listen on ${HOST}:${PORT}: ${err.code}`);
    process.exit(1);
  }
  console.log(`TechShelf API running on http://${HOST}:${PORT}`);
});