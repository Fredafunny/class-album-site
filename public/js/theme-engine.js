/* 主題引擎：登錄主題、按需載入主題檔案、提供素材與樣式 */
(function () {
  var T = (window.Theme = { reg: {}, files: { ocean: 1 }, v: "1" });
  T.register = function (d) { T.reg[d.id] = d; };
  T.load = function (id) {
    return new Promise(function (res) {
      if (T.reg[id] || !T.files[id]) return res(T.reg[id] || null);
      var s = document.createElement("script");
      s.src = "/themes/" + id + ".js?v=" + T.v;
      s.onload = function () { res(T.reg[id] || null); };
      s.onerror = function () { res(null); };
      document.head.appendChild(s);
    });
  };
  T.art = function (id, slot) {
    var d = T.reg[id];
    return (d && d.art && d.art[slot]) || "";
  };
  T.style = function (id) {
    var d = T.reg[id], el = document.getElementById("theme-css");
    if (!el) { el = document.createElement("style"); el.id = "theme-css"; document.head.appendChild(el); }
    el.textContent = (d && d.css) || "";
  };
})();
