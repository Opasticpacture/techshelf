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
  }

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