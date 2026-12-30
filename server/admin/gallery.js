(() => {
  "use strict";

  const { icon, imagePath, esc } = window.Admin;
  const dialog = document.createElement("dialog");
  dialog.className = "gallery";
  dialog.setAttribute("aria-labelledby", "galleryTitle");
  dialog.innerHTML = `
    <header class="gallery__head">
      <span class="gallery__brand" aria-hidden="true">${icon("image")}</span>
      <div class="gallery__identity"><small>截图预览</small><h2 id="galleryTitle"></h2></div>
      <div class="gallery__tools">
        <button type="button" data-zoom aria-pressed="false">原始尺寸</button>
        <button type="button" data-full aria-label="进入浏览器全屏" title="进入浏览器全屏">${icon("expand")}</button>
        <button type="button" data-dismiss aria-label="关闭截图预览" title="关闭截图预览（Esc）" autofocus>${icon("close")}</button>
      </div>
    </header>
    <div class="gallery__stage">
      <div class="gallery__image"></div><p class="gallery__status" role="status" hidden></p>
      <button type="button" class="gallery__arrow" data-step="-1" aria-label="上一张" title="上一张（←）">${icon("left")}</button>
      <button type="button" class="gallery__arrow" data-step="1" aria-label="下一张" title="下一张（→）">${icon("right")}</button>
    </div>
    <footer class="gallery__foot">
      <div class="gallery__caption" aria-live="polite" aria-atomic="true"><strong></strong><span></span></div>
      <div class="gallery__strip" role="group" aria-label="选择截图"></div>
      <a class="gallery__manage" hidden>管理作品 ↗</a>
    </footer>`;
  document.body.append(dialog);
  const find = (selector) => dialog.querySelector(selector);
  const frame = find(".gallery__image");
  const strip = find(".gallery__strip");
  const zoom = find("[data-zoom]");
  const fullscreen = find("[data-full]");
  const status = find(".gallery__status");
  let images = [];
  let current = 0;
  let opener = null;
  let ownFullscreen = false;
  let touch = null;

  function setZoom(on) {
    dialog.classList.toggle("is-zoomed", on);
    zoom.setAttribute("aria-pressed", String(on));
    zoom.textContent = on ? "适应屏幕" : "原始尺寸";
    frame.scrollTo(0, 0);
  }

  function show(index) {
    current = (index + images.length) % images.length;
    const item = images[current];
    const filename = item.filename || item.path.split(/[?#]/)[0].split("/").pop();
    find("#galleryTitle").textContent = item.title;
    find(".gallery__caption strong").textContent = (current + 1) + " / " + images.length;
    find(".gallery__caption span").textContent = filename;
    const manage = find(".gallery__manage");
    manage.hidden = !item.href;
    if (item.href) manage.href = item.href;
    for (const [i, button] of Array.from(strip.children).entries()) {
      button.setAttribute("aria-current", String(i === current));
      button.tabIndex = i === current ? 0 : -1;
    }
    const thumb = strip.children[current];
    if (strip.contains(document.activeElement)) thumb.focus({ preventScroll: true });
    thumb.scrollIntoView({ block: "nearest", inline: "center" });

    setZoom(false);
    status.textContent = "正在加载截图…";
    status.hidden = false;
    frame.setAttribute("aria-busy", "true");
    zoom.disabled = true;
    const img = document.createElement("img");
    img.dataset.galleryMain = "";
    img.alt = item.title + " · " + filename;
    img.draggable = false;
    const preferred = imagePath(item.path);
    const original = /^https?:\/\//i.test(item.path) ? item.path : "/" + item.path.replace(/^\/+/, "");
    const local = [...new Set([preferred, original])];
    const sources = local.concat(local.filter((p) => p.startsWith("/resources/"))
      .map((path) => "https://appspace-assets.oss-cn-beijing.aliyuncs.com" + path));
    let attempt = 0;
    img.onload = () => {
      if (img.parentElement !== frame) return;
      zoom.disabled = false;
      status.hidden = true;
      frame.setAttribute("aria-busy", "false");
    };
    img.onerror = () => {
      if (img.parentElement !== frame) return;
      if (++attempt < sources.length) img.src = sources[attempt];
      else {
        img.hidden = true;
        status.textContent = "图片加载失败";
        frame.setAttribute("aria-busy", "false");
      }
    };
    frame.replaceChildren(img);
    img.src = sources[0];
  }

  window.Admin.openGallery = (items, index, trigger) => {
    if (!items[index]) return;
    images = items;
    opener = trigger;
    strip.innerHTML = items.map((item, i) => `<button type="button" data-index="${i}" aria-label="查看第 ${i + 1} 张">
      <img src="${esc(imagePath(item.path))}" alt="" loading="lazy"></button>`).join("");
    strip.hidden = items.length === 1;
    dialog.querySelectorAll("[data-step]").forEach((button) => { button.hidden = items.length === 1; });
    fullscreen.hidden = !document.fullscreenEnabled;
    dialog.showModal();
    show(index);
  };

  dialog.addEventListener("click", (event) => {
    const button = event.target.closest("button");
    if (!button) return;
    if (button.hasAttribute("data-dismiss")) dialog.close();
    else if (button.dataset.step) show(current + Number(button.dataset.step));
    else if (button.dataset.index !== undefined) show(Number(button.dataset.index));
    else if (button === zoom) setZoom(!dialog.classList.contains("is-zoomed"));
  });
  fullscreen.addEventListener("click", async () => {
    try {
      if (document.fullscreenElement) await document.exitFullscreen();
      else {
        await document.documentElement.requestFullscreen();
        ownFullscreen = true;
        if (!dialog.open) await document.exitFullscreen();
      }
    } catch { /* 页面全屏预览始终可用。 */ }
  });
  document.addEventListener("fullscreenchange", () => {
    if (!document.fullscreenElement) ownFullscreen = false;
    const label = document.fullscreenElement ? "退出浏览器全屏" : "进入浏览器全屏";
    fullscreen.title = label;
    fullscreen.setAttribute("aria-label", label);
  });
  dialog.addEventListener("keydown", (event) => {
    const steps = { ArrowLeft: -1, ArrowUp: -1, ArrowRight: 1, ArrowDown: 1 };
    if (!Object.hasOwn(steps, event.key) || event.altKey || event.metaKey || event.ctrlKey) return;
    event.preventDefault();
    show(current + steps[event.key]);
  });
  frame.addEventListener("dblclick", () => { if (!zoom.disabled) zoom.click(); });
  frame.addEventListener("pointerdown", (event) => {
    touch = null;
    if (event.pointerType === "mouse" || !event.isPrimary || dialog.classList.contains("is-zoomed")) return;
    touch = { x: event.clientX, y: event.clientY, id: event.pointerId };
    frame.setPointerCapture(event.pointerId);
  });
  frame.addEventListener("pointercancel", () => { touch = null; });
  frame.addEventListener("pointerup", (event) => {
    if (touch?.id !== event.pointerId) return;
    const dx = event.clientX - touch.x;
    const dy = event.clientY - touch.y;
    touch = null;
    if (Math.abs(dx) > 42 && Math.abs(dx) > 1.4 * Math.abs(dy)) show(current + (dx < 0 ? 1 : -1));
  });
  dialog.addEventListener("close", () => {
    if (ownFullscreen && document.fullscreenElement) document.exitFullscreen().catch(() => {});
    ownFullscreen = false;
    touch = null;
    images = [];
    strip.replaceChildren();
    frame.replaceChildren();
    opener?.focus({ preventScroll: true });
    opener = null;
  });
})();
