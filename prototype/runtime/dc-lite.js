/*
 * dc-lite.js: a small, dependency-light runtime that runs the ACD 2.0 design
 * prototype outside the design tool it was drawn in.
 *
 * It understands exactly the template features the prototype uses:
 *   {{ dotted.path }} in text and attributes, <sc-if value>, <sc-for list as>,
 *   onClick / onChange / onKeyDown handlers, and a React-like component class
 *   (state, setState(patch, callback), renderVals(), componentDidUpdate).
 * DOM updates are applied with morphdom (MIT) so focus and caret survive re-renders.
 *
 * Prototype tooling only. It is NOT meant for production use.
 */
(function (global) {
  "use strict";

  var HOLE = /\{\{\s*([^}]+?)\s*\}\}/g;
  var SINGLE = /^\s*\{\{\s*([^}]+?)\s*\}\}\s*$/;
  var BOOL = { checked: 1, disabled: 1, selected: 1, hidden: 1, readonly: 1, required: 1, open: 1, multiple: 1, autofocus: 1 };
  var EVENTS = { onclick: "click", onchange: "change", onkeydown: "keydown" };
  var TEXTY = /^(text|search|email|password|url|tel|number|date|)$/;

  function lookup(scopes, path) {
    var parts = path.split(".");
    var head = parts[0];
    for (var i = 0; i < scopes.length; i++) {
      var sc = scopes[i];
      if (sc != null && typeof sc === "object" && head in sc) {
        var v = sc[head];
        for (var j = 1; j < parts.length; j++) {
          if (v == null) return undefined;
          v = v[parts[j]];
        }
        return v;
      }
    }
    return undefined;
  }

  function textOf(v) {
    return v == null || typeof v === "boolean" ? "" : String(v);
  }

  function interpolate(str, scopes) {
    return str.replace(HOLE, function (_, p) { return textOf(lookup(scopes, p)); });
  }

  // Turn the design tool's control tags into <template> elements, which the HTML
  // parser accepts anywhere (inside lists, selects and tables alike).
  function prepare(src) {
    return src
      .replace(/<sc-if\b/g, '<template data-sc="if"')
      .replace(/<sc-for\b/g, '<template data-sc="for"')
      .replace(/<\/sc-(if|for)>/g, "</template>");
  }

  // Every rendered element gets a stable key (its source node plus loop position), so that
  // morphdom updates elements in place even when conditional siblings appear or disappear.
  var srcIds = new WeakMap(), srcSeq = 0;
  function srcId(n) {
    var id = srcIds.get(n);
    if (!id) { id = "s" + (srcSeq++); srcIds.set(n, id); }
    return id;
  }

  function Renderer(handlers) {
    this.handlers = handlers;
    this.seq = 0;
  }

  Renderer.prototype.children = function (parentSrc, scopes, out, loop) {
    for (var n = parentSrc.firstChild; n; n = n.nextSibling) this.node(n, scopes, out, loop || "");
  };

  Renderer.prototype.node = function (n, scopes, out, loop) {
    if (n.nodeType === 3) {
      out.appendChild(document.createTextNode(n.nodeValue.indexOf("{{") >= 0 ? interpolate(n.nodeValue, scopes) : n.nodeValue));
      return;
    }
    if (n.nodeType !== 1) return;
    var tag = n.localName;
    if (tag === "helmet") return;
    if (tag === "template" && n.getAttribute("data-sc")) {
      var kind = n.getAttribute("data-sc");
      if (kind === "if") {
        var m = SINGLE.exec(n.getAttribute("value") || "");
        if (m && lookup(scopes, m[1])) this.children(n.content, scopes, out, loop);
      } else {
        var lm = SINGLE.exec(n.getAttribute("list") || "");
        var list = lm ? lookup(scopes, lm[1]) : null;
        var as = n.getAttribute("as") || "item";
        if (list && list.length) {
          for (var i = 0; i < list.length; i++) {
            var frame = {}; frame[as] = list[i];
            this.children(n.content, [frame].concat(scopes), out, loop + "/" + srcId(n) + ":" + i);
          }
        }
      }
      return;
    }
    var el = n.namespaceURI && n.namespaceURI !== "http://www.w3.org/1999/xhtml"
      ? document.createElementNS(n.namespaceURI, tag)
      : document.createElement(tag);
    el.__dcKey = srcId(n) + loop;
    var valueSet, hasValue = false;
    for (var a = 0; a < n.attributes.length; a++) {
      var at = n.attributes[a];
      var name = at.name, raw = at.value;
      if (name.indexOf("hint-") === 0) continue;
      var single = SINGLE.exec(raw);
      if (EVENTS[name]) {
        var fn = single ? lookup(scopes, single[1]) : null;
        if (typeof fn === "function") {
          var id = "h" + (this.seq++);
          this.handlers[id] = fn;
          el.setAttribute("data-dc-" + EVENTS[name], id);
        }
        continue;
      }
      var v = single ? lookup(scopes, single[1]) : (raw.indexOf("{{") >= 0 ? interpolate(raw, scopes) : raw);
      if (name === "value" && (tag === "input" || tag === "select" || tag === "textarea")) {
        hasValue = true; valueSet = v == null ? "" : String(v);
        if (tag === "input") el.setAttribute("value", valueSet);
        continue;
      }
      if (BOOL[name]) {
        if (single ? !!v : true) el.setAttribute(name, "");
        continue;
      }
      if (v == null) continue;
      if (typeof v === "boolean") v = String(v);
      el.setAttribute(name, v);
    }
    var target = tag === "template" ? el.content : el;
    this.children(tag === "template" ? n.content : n, scopes, target, loop);
    if (hasValue) {
      if (tag === "select") {
        var opts = el.querySelectorAll("option");
        for (var o = 0; o < opts.length; o++) {
          if (opts[o].value === valueSet) opts[o].setAttribute("selected", "");
          else opts[o].removeAttribute("selected");
        }
        el.setAttribute("data-dc-value", valueSet);
      } else if (tag === "textarea") {
        el.textContent = valueSet;
        el.value = valueSet;
      } else {
        el.value = valueSet;
      }
    }
    out.appendChild(el);
  };

  function isTexty(el) {
    return el.localName === "textarea" || (el.localName === "input" && TEXTY.test((el.getAttribute("type") || "").toLowerCase()));
  }

  function mount(Component, host, templateEl, props) {
    var src = templateEl.content;
    var handlers = {};
    var comp = new Component(props || {});
    if (!comp.state) comp.state = {};
    var pending = false, prevForUpdate = null, callbacks = [], depth = 0;

    function render() {
      handlers = {};
      var r = new Renderer(handlers);
      var vals = comp.renderVals ? comp.renderVals() : {};
      var next = document.createElement(host.localName);
      r.children(src, [vals], next);
      // morphdom may move an element to keep keyed order, which blurs it: remember focus and caret.
      var ae = document.activeElement, caret = null;
      if (ae && host.contains(ae)) { try { caret = [ae.selectionStart, ae.selectionEnd]; } catch (e) { caret = null; } } else ae = null;
      global.morphdom(host, next, {
        childrenOnly: true,
        getNodeKey: function (node) { return node.__dcKey; },
        onBeforeElUpdated: function (fromEl, toEl) {
          if (fromEl.isEqualNode(toEl)) return false;
          return true;
        }
      });
      if (ae && document.activeElement !== ae && host.contains(ae)) {
        try { ae.focus({ preventScroll: true }); if (caret && caret[0] != null) ae.setSelectionRange(caret[0], caret[1]); } catch (e) {}
      }
      var sels = host.querySelectorAll("select[data-dc-value]");
      for (var i = 0; i < sels.length; i++) {
        var want = sels[i].getAttribute("data-dc-value");
        if (sels[i].value !== want) sels[i].value = want;
      }
      r.handlers = handlers;
    }

    function flush() {
      pending = false;
      if (++depth > 50) { depth = 0; console.error("dc-lite: update loop stopped"); return; }
      var prev = prevForUpdate; prevForUpdate = null;
      var cbs = callbacks; callbacks = [];
      render();
      if (comp.componentDidUpdate) comp.componentDidUpdate(comp.props, prev);
      for (var i = 0; i < cbs.length; i++) { try { cbs[i](); } catch (e) { console.error(e); } }
      if (!pending) depth = 0;
    }

    comp.setState = function (patch, cb) {
      if (!prevForUpdate) prevForUpdate = comp.state;
      var p = typeof patch === "function" ? patch(comp.state, comp.props) : patch;
      if (p) comp.state = Object.assign({}, comp.state, p);
      if (cb) callbacks.push(cb);
      if (!pending) { pending = true; Promise.resolve().then(flush); }
    };
    comp.forceUpdate = function (cb) { comp.setState(null, cb); };

    function dispatch(type, e) {
      var stopped = false;
      var native = e.stopPropagation;
      e.stopPropagation = function () { stopped = true; native.call(e); };
      var handled = false;
      for (var el = e.target; el && el !== host.parentNode; el = el.parentNode) {
        if (el.nodeType !== 1) continue;
        var id = el.getAttribute("data-dc-" + type);
        if (id && handlers[id]) {
          handled = true;
          try { handlers[id](e); } catch (err) { console.error(err); }
          if (stopped) break;
        }
      }
      if (handled && !pending) { pending = true; Promise.resolve().then(flush); }
    }

    host.addEventListener("click", function (e) { dispatch("click", e); });
    host.addEventListener("keydown", function (e) { dispatch("keydown", e); });
    host.addEventListener("input", function (e) { if (isTexty(e.target)) dispatch("change", e); });
    host.addEventListener("change", function (e) { if (!isTexty(e.target)) dispatch("change", e); });

    render();
    return comp;
  }

  function DCLogic(props) {
    this.props = props || {};
    this.state = {};
  }
  DCLogic.prototype.setState = function () { throw new Error("dc-lite: component not mounted"); };

  global.DCLogic = DCLogic;
  global.DCLite = { mount: mount, prepare: prepare };
})(window);
