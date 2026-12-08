# Chemable for LibreOffice
# Structures from Chemable are SVG pictures that carry the Chemable data (<desc id="chemable-data">).
# Double-click one (or right-click > Edit in Chemable) to open it in Chemable; every Ctrl+S there replaces
# the picture in the document. Insert > Structure from Chemable inserts what is selected in Chemable.
# Talks to Chemable through its local bridge (127.0.0.1, token from the installation).
import base64, json, os, re, subprocess, sys, tempfile, threading, time, traceback, urllib.error, urllib.request

import uno
import unohelper
from com.sun.star.awt import XCallback, Size, Point
from com.sun.star.beans import PropertyValue
from com.sun.star.frame import XDispatch, XDispatchProvider, XDispatchProviderInterceptor, XInterceptorInfo
from com.sun.star.lang import XInitialization, XServiceInfo, XEventListener
from com.sun.star.task import XJob
from com.sun.star.ui import XContextMenuInterceptor

CONFIG = json.loads(base64.b64decode("__CHEMABLE_CONFIG__").decode("utf-8"))
BASE = "http://127.0.0.1:%d" % int(CONFIG.get("port", 47815))
TOKEN = CONFIG.get("token", "")
PROTO = "org.chemable.lo:"
GRAPHIC_DIALOG = ".uno:GraphicDialog"           # what a double-click on a picture runs in Writer
PASTE = ".uno:Paste"                            # Ctrl+V
_CLIP_SVG = re.compile(rb"<!--chemable-svg:([A-Za-z0-9+/=]+)-->")
_opener = urllib.request.build_opener(urllib.request.ProxyHandler({}))
_DESC = re.compile(rb'<desc id="chemable-data">([\s\S]*?)</desc>')


def log(*parts):
    try:
        sys.stderr.write("[chemable] " + " ".join(str(p) for p in parts) + "\n")
    except Exception:
        pass


def pv(name, value):
    p = PropertyValue()
    p.Name, p.Value = name, value
    return p


def named(seq):
    out = {}
    for nv in seq or ():
        try:
            out[nv.Name] = nv.Value
        except Exception:
            pass
    return out


# ------------------------------------------------------------------ bridge
def api(method, path, body=None, timeout=40):
    data = json.dumps(body).encode("utf-8") if body is not None else None
    req = urllib.request.Request(BASE + path, data=data, method=method,
                                 headers={"X-Chemable-Token": TOKEN, "Content-Type": "application/json"})
    try:
        with _opener.open(req, timeout=timeout) as r:
            return json.loads(r.read().decode("utf-8"))
    except urllib.error.HTTPError as e:
        try:
            msg = json.loads(e.read().decode("utf-8")).get("error")
        except Exception:
            msg = None
        raise RuntimeError(msg or ("HTTP %d" % e.code))


def ping():
    try:
        with _opener.open(BASE + "/ping", timeout=1.5) as r:
            return json.loads(r.read().decode("utf-8")).get("app") == "chemable"
    except Exception:
        return False


def ensure_chemable(main_window=False):
    """True when Chemable answers; starts it if needed (for editing without its main window)."""
    if ping():
        return True
    cmd = [c for c in CONFIG.get("launch") or [] if not (main_window and c == "--office")]
    if not cmd:
        return False
    env = {k: v for k, v in os.environ.items()
           if k not in ("PYTHONPATH", "PYTHONHOME", "LD_LIBRARY_PATH", "URE_BOOTSTRAP") and not k.startswith("SAL_")}
    kw = {"stdin": subprocess.DEVNULL, "stdout": subprocess.DEVNULL, "stderr": subprocess.DEVNULL, "env": env}
    if os.name == "nt":
        kw["creationflags"] = 0x00000008 | 0x00000200      # DETACHED_PROCESS | CREATE_NEW_PROCESS_GROUP
    else:
        kw["start_new_session"] = True
    try:
        subprocess.Popen(cmd, **kw)
    except Exception as e:
        log("could not start Chemable:", e)
        return False
    for _ in range(80):
        time.sleep(0.5)
        if ping():
            return True
    return False


# ------------------------------------------------------------------ UI thread
class _Callback(unohelper.Base, XCallback):
    def __init__(self, fn):
        self.fn = fn

    def notify(self, data):
        try:
            self.fn()
        except Exception:
            log(traceback.format_exc())


def on_main(ctx, fn):
    """Document changes only on LibreOffice's main thread."""
    ac = ctx.ServiceManager.createInstanceWithContext("com.sun.star.awt.AsyncCallback", ctx)
    ac.addCallback(_Callback(fn), None)


def message(ctx, frame, text):
    def show():
        try:
            tk = ctx.ServiceManager.createInstanceWithContext("com.sun.star.awt.Toolkit", ctx)
            parent = frame.getContainerWindow() if frame is not None else None
            box = tk.createMessageBox(parent, uno.Enum("com.sun.star.awt.MessageBoxType", "INFOBOX"), 1, "Chemable", text)
            box.execute()
        except Exception:
            log(text)
    on_main(ctx, show)


# ------------------------------------------------------------------ pictures
def _provider(ctx):
    return ctx.ServiceManager.createInstanceWithContext("com.sun.star.graphic.GraphicProvider", ctx)


def load_graphic(ctx, data):
    stream = ctx.ServiceManager.createInstanceWithArgumentsAndContext(
        "com.sun.star.io.SequenceInputStream", (uno.ByteSequence(data),), ctx)
    return _provider(ctx).queryGraphic((pv("InputStream", stream),))


def graphic_bytes(ctx, g):
    fd, p = tempfile.mkstemp(suffix=".svg")
    os.close(fd)
    try:
        _provider(ctx).storeGraphic(g, (pv("URL", uno.systemPathToFileUrl(p)), pv("MimeType", g.MimeType)))
        with open(p, "rb") as f:
            return f.read()
    finally:
        try:
            os.remove(p)
        except OSError:
            pass


def payload_of(ctx, obj):
    """Chemable data of a picture, or None. LibreOffice keeps SVG pictures unchanged, so the data survives."""
    try:
        g = obj.Graphic
        if g is None or g.MimeType != "image/svg+xml":
            return None
        m = _DESC.search(graphic_bytes(ctx, g))
        if not m:
            return None
        text = m.group(1).decode("utf-8")
        d = json.loads(text)
        return text if isinstance(d.get("atoms"), list) else None
    except Exception:
        return None


def as_graphic(sel):
    if sel is None:
        return None
    try:
        if sel.supportsService("com.sun.star.text.TextGraphicObject"):
            return sel
    except Exception:
        pass
    try:
        if sel.getCount() == 1:
            s = sel.getByIndex(0)
            if s.supportsService("com.sun.star.drawing.GraphicObjectShape"):
                return s
    except Exception:
        pass
    return None


def selected_graphic(frame):
    try:
        return as_graphic(frame.getController().getSelection())
    except Exception:
        return None


def _is_writer_object(obj):
    try:
        return obj.supportsService("com.sun.star.text.TextGraphicObject")
    except Exception:
        return False


def _get_size(obj):
    return obj.Size if _is_writer_object(obj) else obj.getSize()


def _set_size(obj, s):
    if _is_writer_object(obj):
        obj.Size = s
    else:
        obj.setSize(s)


def replace(ctx, obj, svg):
    """New picture, same scale the user gave the old one."""
    old = obj.Graphic
    k = 1.0
    try:
        cur, nat = _get_size(obj), old.Size100thMM
        if nat.Width > 0 and cur.Width > 0:
            k = cur.Width / nat.Width
    except Exception:
        pass
    g = load_graphic(ctx, svg)
    obj.Graphic = g
    n = g.Size100thMM
    if n.Width > 0:
        _set_size(obj, Size(int(round(n.Width * k)), int(round(n.Height * k))))


def insert(ctx, frame, svg):
    ctrl = frame.getController()
    model = ctrl.getModel()
    g = load_graphic(ctx, svg)
    n = g.Size100thMM
    if model.supportsService("com.sun.star.text.TextDocument"):
        obj = model.createInstance("com.sun.star.text.TextGraphicObject")
        obj.Graphic = g
        obj.AnchorType = uno.Enum("com.sun.star.text.TextContentAnchorType", "AS_CHARACTER")
        obj.Size = Size(n.Width, n.Height)
        vc = ctrl.getViewCursor()
        vc.getText().insertTextContent(vc, obj, False)
        return obj
    shape = model.createInstance("com.sun.star.drawing.GraphicObjectShape")
    if model.supportsService("com.sun.star.sheet.SpreadsheetDocument"):
        page = ctrl.getActiveSheet().getDrawPage()
        try:
            pos = ctrl.getSelection().getCellByPosition(0, 0).Position
        except Exception:
            pos = Point(1000, 1000)
    else:
        page = ctrl.getCurrentPage()
        pos = Point(max(0, (page.Width - n.Width) // 2), max(0, (page.Height - n.Height) // 2))
    page.add(shape)
    shape.Graphic = g
    shape.setSize(Size(n.Width, n.Height))
    shape.setPosition(pos)
    return shape


# ------------------------------------------------------------------ editing
class Session(threading.Thread):
    """One structure open in Chemable. obj None: new structure, inserted on the first Ctrl+S."""

    def __init__(self, ctx, frame, obj, data):
        threading.Thread.__init__(self, daemon=True)
        self.ctx, self.frame, self.obj, self.data = ctx, frame, obj, data
        self.dead = False

    def run(self):
        try:
            if not ensure_chemable():
                message(self.ctx, self.frame, "Chemable is not running and could not be started.\nStart Chemable and try again.")
                return
            sid = api("POST", "/edit", {"data": self.data or "", "source": "LibreOffice"})["id"]
            after, errors = 0, 0
            while not self.dead:
                try:
                    r = api("GET", "/updates?id=%s&after=%d" % (sid, after), timeout=40)
                    errors = 0
                except Exception:
                    errors += 1
                    if errors > 20:
                        break
                    time.sleep(1.5)
                    continue
                u = r.get("update")
                if u and u.get("svg"):
                    svg = u["svg"].encode("utf-8")
                    on_main(self.ctx, lambda svg=svg: self.apply(svg))
                after = r.get("seq", after)
                if r.get("closed"):
                    break
            if self.dead:
                try:
                    api("POST", "/close?id=%s" % sid, {})
                except Exception:
                    pass
        except Exception as e:
            message(self.ctx, self.frame, "Chemable: %s" % e)

    def apply(self, svg):
        try:
            if self.obj is None:
                self.obj = insert(self.ctx, self.frame, svg)
            else:
                replace(self.ctx, self.obj, svg)
        except Exception:
            log(traceback.format_exc())
            self.dead = True          # picture deleted or document closed


def start_edit(ctx, frame, obj=None):
    obj = obj or selected_graphic(frame)
    data = payload_of(ctx, obj) if obj is not None else None
    if not data:
        message(ctx, frame, "Select a structure that was inserted from Chemable.")
        return False
    Session(ctx, frame, obj, data).start()
    return True


def insert_from_chemable(ctx, frame):
    try:
        if not ping():
            # nothing to insert yet: open Chemable, the user draws, then inserts again
            ok = ensure_chemable(main_window=True)
            message(ctx, frame, "Chemable is open. Draw or select the structure there, then choose Insert > Structure from Chemable again."
                    if ok else "Chemable is not running and could not be started.")
            return
        u = api("GET", "/selection")
        svg = (u.get("svg") or "").encode("utf-8")
        if svg:
            on_main(ctx, lambda: insert(ctx, frame, svg))
    except Exception as e:
        message(ctx, frame, str(e))


def clipboard_svg(ctx):
    """SVG (with data) that Chemable put into the HTML of the clipboard, or None."""
    try:
        cb = ctx.ServiceManager.createInstanceWithContext("com.sun.star.datatransfer.clipboard.SystemClipboard", ctx)
        t = cb.getContents()
        if t is None:
            return None
        for f in t.getTransferDataFlavors():
            if not f.MimeType.lower().startswith("text/html"):
                continue
            data = t.getTransferData(f)
            data = data.value if hasattr(data, "value") else data
            if isinstance(data, str):
                data = data.encode("utf-8", "replace")
            m = _CLIP_SVG.search(bytes(data))
            if m:
                return base64.b64decode(m.group(1))
    except Exception:
        log(traceback.format_exc())
    return None


# ------------------------------------------------------------------ hooks into the document window
class Interceptor(unohelper.Base, XDispatchProviderInterceptor, XInterceptorInfo, XDispatch):
    """Double-click on a Chemable picture opens Chemable instead of the picture dialog.
    Ctrl+V of a structure copied in Chemable inserts it as an editable SVG."""

    def __init__(self, ctx, frame):
        self.ctx, self.frame = ctx, frame
        self.master = self.slave = None

    def getInterceptedURLs(self):
        return (GRAPHIC_DIALOG, PASTE)

    def getSlaveDispatchProvider(self):
        return self.slave

    def setSlaveDispatchProvider(self, p):
        self.slave = p

    def getMasterDispatchProvider(self):
        return self.master

    def setMasterDispatchProvider(self, p):
        self.master = p

    def queryDispatch(self, url, target, flags):
        if url.Complete in (GRAPHIC_DIALOG, PASTE):
            return self
        return self.slave.queryDispatch(url, target, flags) if self.slave else None

    def queryDispatches(self, requests):
        return tuple(self.queryDispatch(r.FeatureURL, r.FrameName, r.SearchFlags) for r in requests)

    def _inner(self, url):
        return self.slave.queryDispatch(url, "_self", 0) if self.slave else None

    def dispatch(self, url, args):
        if url.Complete == PASTE:
            svg = clipboard_svg(self.ctx)
            if svg:
                try:
                    insert(self.ctx, self.frame, svg)
                    return
                except Exception:
                    log(traceback.format_exc())
        else:
            obj = selected_graphic(self.frame)
            if obj is not None and payload_of(self.ctx, obj):
                start_edit(self.ctx, self.frame, obj)
                return
        d = self._inner(url)
        if d is not None:
            d.dispatch(url, args)

    def addStatusListener(self, listener, url):
        d = self._inner(url)
        if d is not None:
            d.addStatusListener(listener, url)

    def removeStatusListener(self, listener, url):
        d = self._inner(url)
        if d is not None:
            d.removeStatusListener(listener, url)


class MenuInterceptor(unohelper.Base, XContextMenuInterceptor):
    """Right-click on a Chemable picture: Edit in Chemable."""

    def __init__(self, ctx, frame):
        self.ctx, self.frame = ctx, frame

    def notifyContextMenuExecute(self, event):
        ignored = uno.Enum("com.sun.star.ui.ContextMenuInterceptorAction", "IGNORED")
        try:
            obj = selected_graphic(self.frame)
            if obj is None or not payload_of(self.ctx, obj):
                return ignored
            menu = event.ActionTriggerContainer
            item = menu.createInstance("com.sun.star.ui.ActionTrigger")
            item.setPropertyValue("Text", "Edit in Chemable")
            item.setPropertyValue("CommandURL", PROTO + "edit")
            menu.insertByIndex(0, item)
            menu.insertByIndex(1, menu.createInstance("com.sun.star.ui.ActionTriggerSeparator"))
            return uno.Enum("com.sun.star.ui.ContextMenuInterceptorAction", "EXECUTE_MODIFIED")
        except Exception:
            log(traceback.format_exc())
            return ignored


class _FrameGone(unohelper.Base, XEventListener):
    def __init__(self, frame):
        self.frame = frame

    def disposing(self, event):
        _attached[:] = [(f, i) for f, i in _attached if f != self.frame]


_attached = []


def attach(ctx, frame):
    if frame is None:
        return
    for f, _ in _attached:
        if f == frame:
            return
    try:
        ic = Interceptor(ctx, frame)
        frame.registerDispatchProviderInterceptor(ic)
        try:
            frame.getController().registerContextMenuInterceptor(MenuInterceptor(ctx, frame))
        except Exception:
            pass
        _attached.append((frame, ic))
        frame.addEventListener(_FrameGone(frame))
    except Exception:
        log(traceback.format_exc())


def attach_all(ctx):
    try:
        desk = ctx.ServiceManager.createInstanceWithContext("com.sun.star.frame.Desktop", ctx)
        frames = desk.getFrames()
        for i in range(frames.getCount()):
            f = frames.getByIndex(i)
            if f.getController() is not None:
                attach(ctx, f)
    except Exception:
        log(traceback.format_exc())


# ------------------------------------------------------------------ UNO components
class Handler(unohelper.Base, XInitialization, XDispatchProvider, XDispatch, XServiceInfo):
    """Commands org.chemable.lo:insert / :new / :edit (Insert menu, context menu)."""
    IMPL = "org.chemable.lo.Handler"

    def __init__(self, ctx, *args):
        self.ctx, self.frame = ctx, None

    def initialize(self, args):
        if args:
            self.frame = args[0]

    def queryDispatch(self, url, target, flags):
        return self if url.Protocol == PROTO else None

    def queryDispatches(self, requests):
        return tuple(self.queryDispatch(r.FeatureURL, r.FrameName, r.SearchFlags) for r in requests)

    def dispatch(self, url, args):
        ctx, frame = self.ctx, self.frame
        attach(ctx, frame)
        if url.Path == "edit":
            start_edit(ctx, frame)
        elif url.Path == "new":
            Session(ctx, frame, None, "").start()
        elif url.Path == "insert":
            threading.Thread(target=insert_from_chemable, args=(ctx, frame), daemon=True).start()

    def addStatusListener(self, listener, url):
        pass

    def removeStatusListener(self, listener, url):
        pass

    def getImplementationName(self):
        return self.IMPL

    def supportsService(self, name):
        return name == "com.sun.star.frame.ProtocolHandler"

    def getSupportedServiceNames(self):
        return ("com.sun.star.frame.ProtocolHandler",)


class Job(unohelper.Base, XJob, XServiceInfo):
    """Runs when a document window opens: hooks double-click and context menu into it."""
    IMPL = "org.chemable.lo.Job"
    _first = True

    def __init__(self, ctx, *args):
        self.ctx = ctx

    def execute(self, args):
        try:
            if Job._first:
                Job._first = False
                attach_all(self.ctx)
            env = named(named(args).get("Environment"))
            frame = env.get("Frame")
            model = env.get("Model")
            if frame is None and model is not None:
                c = model.getCurrentController()
                frame = c.getFrame() if c is not None else None
            attach(self.ctx, frame)
        except Exception:
            log(traceback.format_exc())
        return None

    def getImplementationName(self):
        return self.IMPL

    def supportsService(self, name):
        return name == "com.sun.star.task.Job"

    def getSupportedServiceNames(self):
        return ("com.sun.star.task.Job",)


g_ImplementationHelper = unohelper.ImplementationHelper()
g_ImplementationHelper.addImplementation(Handler, Handler.IMPL, ("com.sun.star.frame.ProtocolHandler",))
g_ImplementationHelper.addImplementation(Job, Job.IMPL, ("com.sun.star.task.Job",))
