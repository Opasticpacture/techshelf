// TechShelf: device search page. Asks the API for devices and shows them in the table.
(function () {
  const form = document.getElementById("search-form");
  const input = document.getElementById("search-input");
  const typeSelect = document.getElementById("type-select");
  const rows = document.getElementById("device-rows");
  const status = document.getElementById("search-status");

  // Coming from the home page search bar (devices.html?q=dell)? Start with that text.
  input.value = new URLSearchParams(window.location.search).get("q") || "";

  async function search() {
    const query = new URLSearchParams({ search: input.value, type: typeSelect.value });
    status.textContent = "Searching...";
    try {
      const res = await fetch("/api/devices?" + query);
      if (res.status === 401) {
        window.location.replace("login.html");
        return;
      }
      const body = await res.json();
      if (!res.ok) {
        status.textContent = body.error || "Search failed.";
        return;
      }
      show(body.devices, body.isAdmin);
    } catch {
      status.textContent = "Can't reach the server.";
    }
  }

  function show(devices, isAdmin) {
    rows.textContent = ""; // clear old results
    document.getElementById("assigned-col").hidden = !isAdmin; // only admins see "Assigned to"
    status.textContent = devices.length + (devices.length === 1 ? " device found" : " devices found");

    for (const d of devices) {
      const row = document.createElement("tr");
      for (const value of [d.name, d.type, d.serial_number]) {
        const cell = document.createElement("td");
        cell.textContent = value; // textContent (not innerHTML), so text from the database can't run as code
        row.appendChild(cell);
      }
      const statusCell = document.createElement("td");
      const badge = document.createElement("span");
      badge.className = "badge " + d.status.toLowerCase().replace(" ", "-"); // e.g. "badge checked-out"
      badge.textContent = d.mine ? d.status + " (you)" : d.status;
      statusCell.appendChild(badge);
      row.appendChild(statusCell);

      // Admins also see who has each device
      if (isAdmin) {
        const assignedCell = document.createElement("td");
        assignedCell.textContent = d.assigned_username || "";
        row.appendChild(assignedCell);
      }

      // Action buttons: check out if available, return if it's mine (and not locked)
      const actionCell = document.createElement("td");
      if (d.status === "Available") {
        actionCell.appendChild(makeButton("Check out", () => act(d.id, "checkout")));
      } else if (d.mine && d.status === "Checked out") {
        actionCell.appendChild(makeButton("Return", () => act(d.id, "return")));
      }
      // Admin buttons: lock/unlock any device, take back any device
      if (isAdmin) {
        if (d.status === "Locked") {
          actionCell.appendChild(makeButton("Unlock", () => act(d.id, "unlock", true)));
        } else {
          actionCell.appendChild(makeButton("Lock", () => act(d.id, "lock", true)));
        }
        if (d.assigned_username) {
          actionCell.appendChild(makeButton("Force return", () => act(d.id, "return", true)));
        }
      }
      row.appendChild(actionCell);
      rows.appendChild(row);
    }
  }

  function makeButton(label, onClick) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "btn-small";
    button.textContent = label;
    button.addEventListener("click", onClick);
    return button;
  }

  // Send an action for one device, then refresh the table.
  // Admin actions go to /api/admin/..., where the server checks the role again.
  async function act(id, action, admin = false) {
    const url = admin ? `/api/admin/devices/${id}/${action}` : `/api/devices/${id}/${action}`;
    try {
      const res = await fetch(url, { method: "POST" });
      if (res.status === 401) {
        window.location.replace("login.html");
        return;
      }
      const body = await res.json();
      await search(); // reload so the new status shows
      status.textContent = body.message || body.error;
    } catch {
      status.textContent = "Can't reach the server.";
    }
  }

  form.addEventListener("submit", (event) => {
    event.preventDefault();
    search();
  });
  typeSelect.addEventListener("change", search);

  search(); // show all devices when the page opens
})();