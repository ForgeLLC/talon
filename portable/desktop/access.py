import json
import sys
import unicodedata
import pyatspi as at

ROLES = {
    at.ROLE_PUSH_BUTTON: "button",
    at.ROLE_PAGE_TAB: "tab",
    at.ROLE_PANEL: "group",
    at.ROLE_MENU: "menu",
    at.ROLE_ENTRY: "field",
    at.ROLE_CHECK_BOX: "check",
    at.ROLE_LINK: "link",
}


def valid(value):
    return (value and len(value.encode("utf-16-le")) <= 320 and
            not any(unicodedata.category(c) in ("Cc", "Cf", "Zl", "Zp") for c in value))


def focused():
    desktop = at.Registry.getDesktop(0)
    matches = []
    for i in range(min(128, desktop.childCount)):
        app = desktop[i]
        for j in range(min(32, app.childCount)):
            window = app[j]
            if window.getState().contains(at.STATE_ACTIVE):
                matches.append((app, window))
    if len(matches) != 1:
        raise RuntimeError()
    return matches[0]


def describe(element, path, include_hidden=False):
    role = element.getRole()
    state = element.getState()
    if role not in ROLES or (not include_hidden and not state.contains(at.STATE_SHOWING)):
        return None
    label = (element.name or "").strip()
    if not valid(label):
        return None
    return dict(role=ROLES[role], name=label, path=path,
                enabled=state.contains(at.STATE_ENABLED) and state.contains(at.STATE_SENSITIVE))


def main():
    request = json.loads(sys.stdin.buffer.read(8192))
    app, window = focused()
    pid, name, title = app.get_process_id(), app.name, window.name
    if not valid(name) or not valid(title):
        raise RuntimeError()
    if request.get('control') and (pid, name, title) != (request["pid"], request["app"], request["title"]):
        raise RuntimeError()
    items = []
    target = None
    queue = [(window, [])]
    for element, path in queue:
        role = element.getRole()
        if role in (at.ROLE_PASSWORD_TEXT, at.ROLE_DOCUMENT_WEB):
            continue
        control = describe(element, path, request.get('operation') == 'reveal')
        if control:
            items.append(control)
            if control == request.get("control"):
                target = element
            if len(items) >= 100:
                break
        if len(path) >= 16 or role in (at.ROLE_ENTRY, at.ROLE_TEXT):
            continue
        for index in range(min(512 - len(queue), element.childCount)):
            queue.append((element[index], path + [index]))
    if focused() != (app, window) or window.name != title:
        raise RuntimeError()
    if not request.get('control'):
        print(json.dumps(dict(pid=pid, app=name, title=title, items=items), ensure_ascii=False))
        return
    expected = request["control"]
    operation = request.get("operation")
    if operation:
        if operation not in ("locate","wait","reveal","write") or target is None:
            raise RuntimeError()
        if sum(i["role"] == expected["role"] and i["name"] == expected["name"] for i in items) != 1:
            raise RuntimeError()
        if operation == "reveal" and not target.getState().contains(at.STATE_SHOWING):
            from gi.repository import Atspi
            import time
            Atspi.Component.scroll_to(target, Atspi.ScrollType.ANYWHERE)
            time.sleep(0.32)
        if describe(target,expected["path"]) != expected or (operation == "wait" and not expected["enabled"]):
            raise RuntimeError()
        x,y,w,h=target.queryComponent().getExtents(at.DESKTOP_COORDS)
        left,top,width,height=window.queryComponent().getExtents(at.DESKTOP_COORDS)
        if x<left or y<top or w<=0 or h<=0 or x+w>left+width or y+h>top+height:
            raise RuntimeError()
        if focused() != (app,window) or window.name != title:
            raise RuntimeError()
        if operation == "write":
            value = request["text"]
            if expected["role"] != "field" or not expected["enabled"] or not valid(value) or len(value.encode("utf-16-le")) > 256:
                raise RuntimeError()
            if not target.getState().contains(at.STATE_EDITABLE) or target.getRole() != at.ROLE_ENTRY:
                raise RuntimeError()
            editor = target.queryEditableText()
            if target.queryText().characterCount != 0 or describe(target, expected["path"]) != expected or focused() != (app, window) or window.name != title:
                raise RuntimeError()
            editor.setTextContents(value)
            text = target.queryText()
            if text.characterCount != len(value) or text.getText(0, len(value)) != value or focused() != (app, window):
                raise RuntimeError()
            print("ok")
            return
        print(json.dumps(dict(x=x,y=y,width=w,height=h)))
        return
    allowed = {"zoom in", "zoom out", "show sidebar", "hide sidebar", "yakınlaştır",
               "uzaklaştır", "kenar çubuğunu göster", "kenar çubuğunu gizle"}
    if expected["name"].casefold() not in allowed:
        raise RuntimeError()
    if target is None or expected["role"] != "button" or not expected["enabled"]:
        raise RuntimeError()
    if sum(item["role"] == "button" and item["name"] == expected["name"] for item in items) != 1:
        raise RuntimeError()
    actions = target.queryAction()
    for index in range(actions.nActions):
        if actions.getName(index) not in ("click", "press"):
            continue
        if describe(target, expected["path"]) != expected or not window.getState().contains(at.STATE_ACTIVE):
            raise RuntimeError()
        if actions.doAction(index):
            print("ok")
            return
        break
    raise RuntimeError()


if __name__ == "__main__":
    try:
        main()
    except Exception:
        sys.exit(1)
