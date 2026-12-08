// Chemable editing for ONLYOFFICE (background plugin, document editor).
// A structure pasted from Chemable (Ctrl+V) is a plain picture that carries the Chemable data in its pixels.
// Double-click it (or right-click > Edit in Chemable): it becomes a Chemable object in the same place and
// opens in Chemable; every Ctrl+S there updates it here. Chemable objects then also open by themselves on
// double-click (the "Chemable" plugin).
(function (window) {
	var BRIDGE = "http://127.0.0.1:%PORT%", TOKEN = "%TOKEN%", OLE_GUID = "%OLE_GUID%";
	var MENU_ID = "chemable-edit";
	var plugin = window.Asc.plugin;
	var lastClick = 0, busy = false;

	function method(name, args) {
		return new Promise(function (resolve) { plugin.executeMethod(name, args || [], resolve); });
	}
	function command(fn, scope, change) {
		window.Asc.scope = scope || {};
		return new Promise(function (resolve) { plugin.callCommand(fn, false, change !== false, resolve); });
	}
	function call(verb, path, body) {
		return fetch(BRIDGE + path, {
			method: verb,
			headers: { "X-Chemable-Token": TOKEN, "Content-Type": "application/json" },
			body: body ? JSON.stringify(body) : undefined
		}).then(function (r) {
			return r.json().then(function (j) { if (!r.ok) throw new Error(j.error || ("HTTP " + r.status)); return j; });
		});
	}
	function wait(ms) { return new Promise(function (resolve) { setTimeout(resolve, ms); }); }

	function notify(text) {
		plugin.executeMethod("ShowWindow", ["chemable-message", {
			url: "message.html#" + encodeURIComponent(text),
			description: "Chemable",
			isVisual: true, isModal: true,
			EditorsSupport: ["word"],
			buttons: [{ text: "OK", primary: true }],
			size: [380, 70]
		}]);
	}
	plugin.button = function (id, windowId) {
		if (windowId) plugin.executeMethod("CloseWindow", [windowId]);
	};

	// Without Chemable running: does the picture carry Chemable data? (first 32 alpha bits = "CHM1")
	function looksLikeChemable(src) {
		return new Promise(function (resolve) {
			var im = new Image();
			im.onload = function () {
				try {
					var c = document.createElement("canvas");
					c.width = im.width; c.height = Math.min(im.height, Math.ceil(32 / im.width));
					var x = c.getContext("2d");
					x.drawImage(im, 0, 0);
					var d = x.getImageData(0, 0, c.width, c.height).data, v = 0;
					for (var i = 0; i < 32; i++) v = v * 2 + (d[i * 4 + 3] & 1);
					resolve(v === 0x43484d31);
				} catch (e) { resolve(false); }
			};
			im.onerror = function () { resolve(false); };
			im.src = src;
		});
	}

	// a file of the document (not a data: URL) as data: URL
	function asDataUrl(url) {
		return new Promise(function (resolve) {
			var x = new XMLHttpRequest();
			x.open("GET", url); x.responseType = "blob";
			x.onload = function () {
				var fr = new FileReader();
				fr.onload = function () { resolve(String(fr.result)); };
				fr.onerror = function () { resolve(null); };
				fr.readAsDataURL(x.response);
			};
			x.onerror = function () { resolve(null); };
			x.send();
		});
	}

	// The selected picture (original file, as data: URL) and its Chemable data.
	// data: null = not from Chemable, undefined = Chemable not running.
	// GetImageDataFromSelection is no use: it renders the picture at screen size, which loses the data.
	async function selectedPicture() {
		var ole = await method("GetSelectedOleObjects");
		if (ole && ole.length) return null;               // objects open by themselves on double-click
		var src = await command(function () {
			var d = Api.GetDocument().GetSelectedDrawings();
			if (!d || d.length !== 1 || d[0].GetClassType() !== "image") return null;
			var j = d[0].ToJSON();
			var m = (typeof j === "string" ? j : JSON.stringify(j)).match(/"rasterImageId":"([^"]+)"/);
			return m ? m[1] : null;
		}, {}, false);
		if (typeof src !== "string" || !src) return null;
		if (src.indexOf("data:") !== 0) src = await asDataUrl(src);
		if (!src) return null;
		try { return { src: src, data: (await call("POST", "/inspect", { image: src })).data || null }; }
		catch (e) { return { src: src, data: undefined }; }
	}

	async function editPicture(fromMenu) {
		if (busy) return;
		busy = true;
		try {
			var pic = await selectedPicture();
			if (!pic) return;
			if (pic.data === undefined) {
				if (await looksLikeChemable(pic.src)) notify("Start Chemable, then double-click the structure again.");
				return;
			}
			if (!pic.data) { if (fromMenu) notify("This picture was not made in Chemable."); return; }
			// becomes a Chemable object in place: same position, size and wrapping
			var ok = await command(function () {
				var s = Asc.scope, doc = Api.GetDocument(), sel = doc.GetSelectedDrawings();
				if (!sel || sel.length !== 1) return false;
				var old = sel[0];
				var obj = Api.CreateOleObject(s.img, old.GetWidth(), old.GetHeight(), s.data, s.guid);
				if (!obj || !doc.ReplaceDrawing(old, obj, true)) return false;
				obj.Select();
				return true;
			}, { img: pic.src, data: pic.data, guid: OLE_GUID });
			if (!ok) return;
			var objectId = await findObject(pic.data);
			if (objectId) edit(objectId, pic.data);
		} catch (e) {
			console.error("Chemable:", e);
		} finally {
			busy = false;
		}
	}

	// the new object: selected, or else the one with exactly this data
	async function findObject(data) {
		for (var i = 0; i < 10; i++) {
			var sel = await method("GetSelectedOleObjects");
			if (sel && sel[0] && sel[0].ApplicationId === OLE_GUID) return sel[0].InternalId;
			var all = (await method("GetAllOleObjects", [OLE_GUID])) || [];
			for (var j = all.length - 1; j >= 0; j--) if (all[j].Data === data) return all[j].InternalId;
			await wait(150);
		}
		return null;
	}

	// --- editing session: Chemable opens the structure, every Ctrl+S there replaces the object
	async function edit(objectId, data) {
		var r = await call("POST", "/edit", { data: data, source: "ONLYOFFICE" });
		var after = 0, natural = JSON.parse(data).widthMm || 0, errors = 0;
		while (true) {
			var u;
			try { u = await call("GET", "/updates?id=" + encodeURIComponent(r.id) + "&after=" + after); errors = 0; }
			catch (e) { if (++errors > 20) return; await wait(1500); continue; }
			if (u.update) {
				natural = await place(objectId, u.update, natural);
				if (natural === null) { call("POST", "/close?id=" + encodeURIComponent(r.id)).catch(function () {}); return; }
			}
			if (u.closed) return;
			after = u.seq;
		}
	}
	// keeps the scale the user gave the object; null when the object is gone
	async function place(objectId, u, natural) {
		var all = (await method("GetAllOleObjects", [OLE_GUID])) || [];
		var cur = all.filter(function (o) { return o.InternalId === objectId; })[0];
		if (!cur) return null;
		var k = natural && cur.Width ? cur.Width / natural : 1;
		var w = u.widthMm * k, h = u.heightMm * k, px = plugin.info.mmToPx || 3.7795;
		await method("EditOleObject", [{
			objectId: objectId, guid: OLE_GUID, data: u.data,
			imgSrc: "data:image/png;base64," + u.png,
			width: w, height: h, widthPix: Math.round(w * px), heightPix: Math.round(h * px)
		}]);
		return u.widthMm;
	}

	plugin.init = function () {};

	// double-click = two clicks within half a second
	plugin.event_onClick = function () {
		var now = Date.now();
		if (now - lastClick < 500) { lastClick = 0; editPicture(false); }
		else lastClick = now;
	};

	// right-click on a picture from Chemable: Edit in Chemable. Always answer, the menu waits for every plugin.
	plugin.event_onContextMenuShow = function (options) {
		var answer = function (items) { plugin.executeMethod("AddContextMenuItem", [{ guid: plugin.guid, items: items }]); };
		if (!options || options.type !== "Image") { answer([]); return; }
		Promise.race([selectedPicture(), wait(1500).then(function () { return null; })]).then(function (pic) {
			answer(pic && pic.data ? [{ id: MENU_ID, text: "Edit in Chemable" }] : []);
		}, function () { answer([]); });
	};
	plugin.attachContextMenuClickEvent(MENU_ID, function () { editPicture(true); });
})(window);
