/** 管理蛛网画布缩放，节点坐标和键盘导航始终使用原始布局坐标。 */
export function createGraphViewport(scroll, canvas) {
  const space = document.createElement("div");
  space.className = "graph-space";
  scroll.append(space);
  space.append(canvas);
  const controls = document.createElement("div");
  controls.className = "graph-zoom-controls";
  controls.setAttribute("aria-label", "蛛网路线缩放");
  const label = document.createElement("span");
  label.textContent = "蛛网路线 · 左键拖动平移，滚轮放大缩小";
  const actions = document.createElement("div");
  const output = document.createElement("span");
  output.setAttribute("aria-live", "polite");
  let layout = null, scale = 1, contentKey = "", viewportSize = "";
  let drag = null, suppressClick = false;

  function endDrag(event) {
    if (!drag || (event && event.pointerId !== drag.pointerId)) return;
    const pointerId = drag.pointerId;
    drag = null;
    scroll.classList.remove("is-dragging");
    if (scroll.hasPointerCapture(pointerId)) scroll.releasePointerCapture(pointerId);
  }
  scroll.addEventListener("pointerdown", (event) => {
    if (!layout || event.pointerType !== "mouse" || event.button !== 0) return;
    const bounds = scroll.getBoundingClientRect();
    // 滚动条保留浏览器原生操作，只有画布内部可发起平移。
    if (event.clientX >= bounds.left + scroll.clientLeft + scroll.clientWidth
      || event.clientY >= bounds.top + scroll.clientTop + scroll.clientHeight) return;
    endDrag();
    suppressClick = false;
    drag = { pointerId: event.pointerId, x: event.clientX, y: event.clientY,
      left: scroll.scrollLeft, top: scroll.scrollTop, moving: false };
  });
  scroll.addEventListener("pointermove", (event) => {
    if (!drag || event.pointerId !== drag.pointerId) return;
    if (!(event.buttons & 1)) { endDrag(event); return; }
    const dx = event.clientX - drag.x, dy = event.clientY - drag.y;
    if (!drag.moving && Math.hypot(dx, dy) < 5) return;
    if (!drag.moving) {
      drag.moving = true;
      suppressClick = true;
      scroll.classList.add("is-dragging");
      scroll.setPointerCapture(event.pointerId);
    }
    event.preventDefault();
    scroll.scrollLeft = drag.left - dx;
    scroll.scrollTop = drag.top - dy;
  });
  scroll.addEventListener("pointerup", endDrag);
  scroll.addEventListener("pointercancel", endDrag);
  scroll.addEventListener("lostpointercapture", endDrag);
  scroll.addEventListener("click", (event) => {
    if (!suppressClick || event.detail === 0) return;
    suppressClick = false;
    event.preventDefault();
    event.stopImmediatePropagation();
  }, true);

  scroll.addEventListener("wheel", (event) => {
    if (!layout || !event.deltaY) return;
    event.preventDefault();
    endDrag();
    const unit = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? scroll.clientHeight : 1;
    const delta = Math.max(-160, Math.min(160, event.deltaY * unit));
    applyScale(scale * Math.exp(-delta * 0.002), true, { x: event.clientX, y: event.clientY });
  }, { passive: false });

  function applyScale(next, keepCenter = true, anchor = null) {
    if (!layout) return;
    const viewportBounds = scroll.getBoundingClientRect();
    const pointer = anchor || { x: viewportBounds.left + scroll.clientLeft + scroll.clientWidth / 2,
      y: viewportBounds.top + scroll.clientTop + scroll.clientHeight / 2 };
    const before = canvas.getBoundingClientRect();
    const contentX = (pointer.x - before.left) / scale;
    const contentY = (pointer.y - before.top) / scale;
    scale = Math.max(0.02, Math.min(1.5, next));
    canvas.style.transform = `scale(${scale})`;
    space.style.width = `${layout.width * scale}px`;
    space.style.height = `${layout.height * scale}px`;
    output.textContent = `${Math.round(scale * 100)}%`;
    if (keepCenter) {
      // 读取新边界也包含画布居中偏移和滚动条宽度变化，缩放时保持鼠标下的内容位置。
      const after = canvas.getBoundingClientRect();
      scroll.scrollLeft += after.left + contentX * scale - pointer.x;
      scroll.scrollTop += after.top + contentY * scale - pointer.y;
    } else {
      scroll.scrollLeft = 0;
      scroll.scrollTop = 0;
    }
  }
  function fit() {
    if (!layout) return;
    applyScale(Math.min(1, (scroll.clientWidth - 4) / layout.width, (Math.min(window.innerHeight * 0.72, 760) - 4) / layout.height), false);
  }
  function button(text, description, action) {
    const element = document.createElement("button");
    element.type = "button";
    element.className = "btn small";
    element.textContent = text;
    element.setAttribute("aria-label", description);
    element.onclick = action;
    return element;
  }
  actions.append(button("−", "缩小蛛网路线", () => applyScale(scale / 1.25)), output,
    button("+", "放大蛛网路线", () => applyScale(scale * 1.25)),
    button("适应画布", "显示完整蛛网路线", fit));
  controls.append(label, actions);
  scroll.before(controls);

  return {
    show(nextLayout, key) {
      endDrag();
      const spiderweb = nextLayout?.kind === "spiderweb";
      controls.hidden = !spiderweb;
      scroll.classList.toggle("spider-scroll", spiderweb);
      canvas.classList.toggle("spider-canvas", spiderweb);
      if (!spiderweb) {
        layout = null;
        contentKey = "";
        scale = 1;
        canvas.style.transform = "";
        space.style.width = "";
        space.style.height = "";
        return;
      }
      const nextViewportSize = `${scroll.clientWidth}:${window.innerHeight}`;
      const changed = key !== contentKey || layout?.width !== nextLayout.width || layout?.height !== nextLayout.height || viewportSize !== nextViewportSize;
      layout = nextLayout;
      contentKey = key;
      viewportSize = nextViewportSize;
      if (changed) fit();
      else applyScale(scale);
    },
  };
}
