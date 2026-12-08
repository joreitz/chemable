// Chemable for ONLYOFFICE: structures are OLE objects that carry the Chemable data. Double-click opens them
// in Chemable (via its local bridge); every Ctrl+S there replaces the picture here.
(function (window) {
	var BRIDGE = "http://127.0.0.1:%PORT%", TOKEN = "%TOKEN%";
	var plugin = window.Asc.plugin;
	var sessionId = null, stopped = false, scale = 1;

	function $(id) { return document.getElementById(id); }
	function say(text) { $("msg").textContent = text; }
	function call(method, path, body) {
		return fetch(BRIDGE + path, {
			method: method,
			headers: { "X-Chemable-Token": TOKEN, "Content-Type": "application/json" },
			body: body ? JSON.stringify(body) : undefined
		}).then(function (r) {
			return r.json().then(function (j) { if (!r.ok) throw new Error(j.error || ("HTTP " + r.status)); return j; });
		});
	}
	// Chemable must be running; wait for it instead of failing. then(waited): waited = it was not running at first
	function whenChemable(then, waited) {
		if (stopped) return;
		fetch(BRIDGE + "/ping").then(function (r) { return r.json(); }).then(function (j) {
			if (j.app === "chemable") then(!!waited); else throw new Error();
		}).catch(function () {
			say("Chemable is not running. Start it – this window connects automatically.");
			setTimeout(function () { whenChemable(then, true); }, 1500);
		});
	}
	function parse(data) {
		try { var d = JSON.parse(data); return d && d.chemable ? d : null; } catch (e) { return null; }
	}
	function close() {
		stopped = true;
		plugin.executeCommand("close", "");
	}

	// Picture + data into the document: new object or replace the double-clicked one
	function place(u, done) {
		var info = plugin.info, w = u.widthMm * scale, h = u.heightMm * scale;
		var isNew = info.objectId === undefined;
		var param = {
			guid: info.guid,
			widthPix: Math.round(info.mmToPx * w), heightPix: Math.round(info.mmToPx * h),
			width: w, height: h,
			imgSrc: "data:image/png;base64," + u.png,
			data: u.data,
			objectId: info.objectId,
			resize: info.resize
		};
		plugin.executeMethod(isNew ? "AddOleObject" : "EditOleObject", [param], function () { if (done) done(isNew); });
	}

	function poll(after) {
		if (stopped) return;
		call("GET", "/updates?id=" + encodeURIComponent(sessionId) + "&after=" + after).then(function (r) {
			var finish = function (isNew) {
				if (isNew) { call("POST", "/close?id=" + encodeURIComponent(sessionId)).catch(function () {}); close(); return; }
				if (r.closed) { close(); return; }
				poll(r.seq);
			};
			if (r.update) { say("Updated. Keep editing in Chemable, or close this window."); place(r.update, finish); }
			else finish(false);
		}, function () {
			if (stopped) return;
			say("Lost the connection to Chemable – retrying…");
			setTimeout(function () { poll(after); }, 1500);
		});
	}

	function edit(data) {
		whenChemable(function () {
			say("Opening in Chemable…");
			call("POST", "/edit", { data: data, source: "ONLYOFFICE" }).then(function (r) {
				sessionId = r.id;
				say(data ? "Editing in Chemable. Ctrl+S there updates the structure here; close this window when you are done."
				         : "Draw the structure in Chemable, then press Ctrl+S there to insert it.");
				poll(0);
			}, function (e) { say("Chemable could not open the structure: " + e.message); });
		});
	}

	function insertFromChemable() {
		$("actions").style.display = "none";
		whenChemable(function (waited) {
			$("actions").style.display = "flex";
			// Chemable just started: let the user pick the structure first
			if (waited) { say("Chemable is ready. Draw or select the structure there, then click Insert."); return; }
			call("GET", "/selection").then(function (u) { place(u, close); },
				function (e) { say(e.message); });
		});
	}

	plugin.init = function (data) {
		var d = parse(data || "");
		if (this.info.isViewMode) { say("The document is read-only."); return; }
		if (d) {
			// keep the size the structure was given in the document
			if (this.info.objectId !== undefined && this.info.width && d.widthMm) scale = this.info.width / d.widthMm;
			edit(data);
			return;
		}
		say("Insert what is selected in Chemable, or draw a new structure. Double-click it later to edit it.");
		$("actions").style.display = "flex";
		$("btn-insert").onclick = insertFromChemable;
		$("btn-new").onclick = function () { $("actions").style.display = "none"; edit(""); };
	};

	plugin.button = function () {
		if (sessionId && !stopped) call("POST", "/close?id=" + encodeURIComponent(sessionId)).catch(function () {});
		close();
	};
})(window);
