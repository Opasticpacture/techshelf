// TechShelf: Profile page. Shows my account details and the devices checked out to me.
(function () {
  const rows = document.getElementById("my-device-rows");
  const status = document.getElementById("profile-status");

  // My account details come from the server (/api/me), not from the browser
  async function loadAccount() {
    const res = await fetch("/api/me");
    if (res.status === 401) {
      window.location.replace("login.html");
      return;
    }
    const body = await res.json();
    document.getElementById("acct-name").textContent = body.user.full_name;
    document.getElementById("acct-username").textContent = body.user.username;
    document.getElementById("acct-role").textContent = body.user.role;
    showMfa(body.user.mfa_enabled);
  }
  // ----- MFA -----
  const mfaStatus = document.getElementById("mfa-status");
  const mfaSetupBtn = document.getElementById("mfa-setup-btn");
  const mfaSetup = document.getElementById("mfa-setup");

  function showMfa(enabled) {
    if (enabled) {
      mfaStatus.textContent = "MFA is ON. You need a code from your authenticator app to log in.";
      mfaSetupBtn.hidden = true;
      mfaSetup.hidden = true;
    } else {
      mfaStatus.textContent = "MFA is OFF. Turn it on so a stolen password is not enough to log in.";
      mfaSetupBtn.hidden = false;
    }
  }

  // Step 1: ask the server for a new secret key and show it
  mfaSetupBtn.addEventListener("click", async () => {
    const res = await fetch("/api/mfa/setup", { method: "POST" });
    const body = await res.json();
    if (!res.ok) {
      mfaStatus.textContent = body.error;
      return;
    }
    document.getElementById("mfa-secret").textContent = body.secret.match(/.{1,4}/g).join(" "); // groups of 4, easier to type
    mfaSetupBtn.hidden = true;
    mfaSetup.hidden = false;
  });

  // Step 2: send the code from the app. MFA only turns on if it matches.
  document.getElementById("mfa-enable-btn").addEventListener("click", async () => {
    const code = document.getElementById("mfa-code").value.trim();
    const res = await fetch("/api/mfa/enable", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ code }),
    });
    const body = await res.json();
    if (res.ok) showMfa(true);
    mfaStatus.textContent = body.message || body.error;
  });
  // The devices checked out to me (/api/my-devices)
  async function loadDevices() {
    const res = await fetch("/api/my-devices");
    if (res.status === 401) {
      window.location.replace("login.html");
      return;
    }
    const body = await res.json();
    rows.textContent = "";
    status.textContent = body.devices.length === 0
      ? "You have no devices checked out."
      : body.devices.length + (body.devices.length === 1 ? " device checked out to you" : " devices checked out to you");

    for (const d of body.devices) {
      const row = document.createElement("tr");
      for (const value of [d.name, d.type, d.serial_number]) {
        const cell = document.createElement("td");
        cell.textContent = value;
        row.appendChild(cell);
      }
      const statusCell = document.createElement("td");
      const badge = document.createElement("span");
      badge.className = "badge " + d.status.toLowerCase().replace(" ", "-");
      badge.textContent = d.status;
      statusCell.appendChild(badge);
      row.appendChild(statusCell);

      const actionCell = document.createElement("td");
      if (d.status === "Checked out") {
        const button = document.createElement("button");
        button.type = "button";
        button.className = "btn-small";
        button.textContent = "Return";
        button.addEventListener("click", () => returnDevice(d.id));
        actionCell.appendChild(button);
      }
      row.appendChild(actionCell);
      rows.appendChild(row);
    }
  }

  async function returnDevice(id) {
    try {
      const res = await fetch(`/api/devices/${id}/return`, { method: "POST" });
      const body = await res.json();
      await loadDevices();
      status.textContent = body.message || body.error;
    } catch {
      status.textContent = "Can't reach the server.";
    }
  }

  loadAccount().catch(() => (status.textContent = "Can't reach the server."));
  loadDevices().catch(() => (status.textContent = "Can't reach the server."));
})();