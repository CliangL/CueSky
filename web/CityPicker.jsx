import React, {
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { createPortal } from "react-dom";
import {
  Check,
  ChevronDown,
  LocateFixed,
  MapPin,
  Search,
  X,
} from "lucide-react";
import { api } from "./lib";
import "./cityPicker.css";

// A glass panel both clips its children and establishes a containing block.
// Keep the results on the visible side of the field, above the soft keyboard.
function usePopup(open, anchor, popup, mode) {
  useLayoutEffect(() => {
    if (!open) return;
    const desktop = mode !== "phone";
    const phoneCard = mode === "phoneWeather";
    const quick = phoneCard || mode === "weather";
    const view = window.visualViewport;
    const field = anchor.current;
    const row = quick ? field : field.parentElement;
    const list = popup.current;
    const scroller = field.closest(".settingsPage, .panel, [role=dialog]");
    function place() {
      const r = field.getBoundingClientRect(),
        fieldBottom = row.getBoundingClientRect().bottom,
        clip = scroller?.getBoundingClientRect();
      const top = (view?.offsetTop || 0) + 10;
      const bottom = top + (view?.height || innerHeight) - 20;
      const left = (view?.offsetLeft || 0) + 10;
      const width = (view?.width || innerWidth) - 20;
      const above = r.top - top - 7,
        below = bottom - fieldBottom - 7;
      const up = below < (desktop ? 355 : 250) && above > below;
      const bounds = desktop ? row.getBoundingClientRect() : r;
      const w = Math.min(
        width,
        quick ? 416 : Math.max(desktop ? 520 : 280, bounds.width),
      );
      const x = phoneCard
        ? bounds.left + (bounds.width - w) / 2
        : quick
          ? bounds.left
          : bounds.right - w;
      list.style.width = w + "px";
      list.style.left = Math.max(left, Math.min(left + width - w, x)) + "px";
      if (phoneCard) {
        // The keyboard can pan the weather button offscreen. Keep the search
        // field and a scrollable row of choices inside the visual viewport.
        const y = Math.max(top, Math.min(fieldBottom + 7, bottom - 210));
        const height = Math.max(0, Math.min(390, bottom - y));
        list.hidden = false;
        list.style.transform = "";
        list.style.top = y + "px";
        list.style.maxHeight = height + "px";
        list.toggleAttribute("data-compact", height < 185);
        return;
      }
      list.style.top = (up ? r.top - 7 : fieldBottom + 7) + "px";
      list.style.transform = up ? "translateY(-100%)" : "";
      list.style.maxHeight =
        Math.max(0, Math.min(desktop ? 390 : 324, up ? above : below)) + "px";
      list.hidden =
        r.bottom <= Math.max(top, clip?.top ?? top) ||
        r.top >= Math.min(bottom, clip?.bottom ?? bottom);
    }
    place();
    const observer = new ResizeObserver(place);
    observer.observe(field);
    observer.observe(row);
    if (scroller) observer.observe(scroller);
    window.addEventListener("scroll", place, true);
    window.addEventListener("resize", place);
    view?.addEventListener("resize", place);
    view?.addEventListener("scroll", place);
    return () => {
      observer.disconnect();
      window.removeEventListener("scroll", place, true);
      window.removeEventListener("resize", place);
      view?.removeEventListener("resize", place);
      view?.removeEventListener("scroll", place);
    };
  }, [open, mode]);
}

export function CityPopover({
  anchor,
  value,
  busy,
  onSelect,
  onDismiss,
  mobile,
}) {
  const card = useRef(null);
  usePopup(true, anchor, card, mobile ? "phoneWeather" : "weather");
  useEffect(() => {
    function outside(e) {
      if (
        !card.current?.contains(e.target) &&
        !anchor.current?.contains(e.target)
      )
        onDismiss();
    }
    document.addEventListener("pointerdown", outside, true);
    document.addEventListener("focusin", outside, true);
    return () => {
      document.removeEventListener("pointerdown", outside, true);
      document.removeEventListener("focusin", outside, true);
    };
  }, [anchor, onDismiss]);

  function close() {
    if (!card.current) return;
    onDismiss();
    anchor.current?.focus({ preventScroll: true });
  }
  return createPortal(
    <div
      ref={card}
      role="dialog"
      aria-label="切换城市"
      aria-busy={busy}
      className={
        "cityPopup placesPopup weatherCities" + (mobile ? " phoneCities" : "")
      }
      onKeyDown={(e) => {
        if (e.nativeEvent.isComposing) return;
        // Resume the desktop tab order at the trigger, outside the portal.
        if (e.key === "Tab") return close();
        if (e.key !== "Escape") return;
        e.stopPropagation();
        e.preventDefault();
        close();
      }}
    >
      <CityPicker
        desktop
        inline
        phoneCard={mobile}
        value={value}
        onSelect={async (place) => {
          if (!busy && (await onSelect(place))) close();
        }}
      />
    </div>,
    document.body,
  );
}

export function CityPicker({
  value,
  onSelect,
  onPending,
  desktop,
  inline,
  phoneCard,
}) {
  const id = useId(),
    input = useRef(null),
    field = useRef(null),
    popup = useRef(null);
  const [expanded, setOpen] = useState(false),
    [draft, setDraft] = useState("");
  const open = inline || expanded;
  const [composing, compose] = useState(false),
    [active, setActive] = useState(-1);
  const [result, setResult] = useState(null),
    [retry, refresh] = useState(0);
  const [directory, setDirectory] = useState(null),
    [group, setGroup] = useState(0),
    [locationNote, note] = useState(""),
    [locating, locate] = useState(false);
  const request = useRef(0);
  const city = value?.city || "",
    q = draft.trim(),
    pending = !!q;
  const browsing = desktop && !q && !composing;
  const current = browsing
    ? directory?.[group]
    : !composing && result?.q === q
      ? result
      : null;
  const items = current?.cities || [];
  const activeId = open && items[active] ? id + "-city-" + active : undefined;
  const warning = "请从候选城市中选择";
  usePopup(open && !inline, field, popup, desktop ? "desktop" : "phone");

  useEffect(
    () => () => {
      request.current++;
    },
    [],
  );
  function stopLocating() {
    request.current++;
    locate(false);
    note("");
  }
  function locateCity() {
    const token = ++request.current;
    const finish = (message, match) => {
      if (token !== request.current) return;
      locate(false);
      if (match) commit(match);
      note(message);
    };
    if (!window.isSecureContext || !navigator.geolocation) {
      finish("浏览器暂不可定位，请使用安全连接或手动选城市。");
      return;
    }
    locate(true);
    note("");
    // Match locally. Only pass an existing catalogue centre to weather and storage.
    try {
      navigator.geolocation.getCurrentPosition(
        async ({ coords }) => {
          if (token !== request.current) return;
          try {
            const { nearestCity } = await import("./cityDirectory.js");
            const match =
              coords.accuracy > 25000
                ? null
                : nearestCity(coords.latitude, coords.longitude);
            finish(
              match
                ? "已匹配附近地点 · " + match.city + "（" + match.region + "）"
                : "附近没有可靠的匹配，请搜索或选择城市。",
              match,
            );
          } catch {
            finish("无法加载城市资料，请手动选择。");
          }
        },
        ({ code }) =>
          finish(
            code === 1
              ? "定位权限未开启，可在浏览器中允许定位或手动选择。"
              : code === 3
                ? "定位超时，请重试或手动选择。"
                : "暂时无法定位，请重试或手动选择。",
          ),
        { enableHighAccuracy: false, maximumAge: 300000, timeout: 10000 },
      );
    } catch {
      finish("暂时无法定位，请手动选择。");
    }
  }

  useEffect(() => {
    if (!open || composing) return;
    let cancelled = false;
    if (browsing) {
      if (!directory)
        import("./cityDirectory.js")
          .then(({ cityGroups }) => {
            if (!cancelled) setDirectory(cityGroups);
          })
          .catch(() => {
            if (!cancelled) setDirectory([{ failed: true }]);
          });
      return () => {
        cancelled = true;
      };
    }
    const timer = setTimeout(
      async () => {
        try {
          const { cities } = await api("cities?q=" + encodeURIComponent(q));
          if (!Array.isArray(cities)) throw Error();
          if (!cancelled) setResult({ q, cities });
        } catch {
          if (!cancelled) setResult({ q, failed: true });
        }
      },
      q ? 220 : 0,
    );
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [open, composing, q, retry, browsing, directory]);

  useLayoutEffect(() => {
    input.current.setCustomValidity(pending ? warning : "");
  }, [pending]);
  useLayoutEffect(() => {
    if (activeId)
      document.getElementById(activeId)?.scrollIntoView({ block: "nearest" });
  }, [activeId]);

  function chooseGroup(index) {
    setGroup(index);
    setActive(-1);
    popup.current.scrollTop = 0;
  }
  function edit(text) {
    const next = !!text.trim();
    if (pending !== next) onPending?.(next);
    setDraft(text);
    setActive(-1);
    setOpen(true);
  }
  function openList() {
    setOpen(true);
    input.current.focus();
  }
  function close() {
    setActive(-1);
    setOpen(false);
  }
  function commit(place) {
    if (inline) return onSelect(place);
    close();
    setDraft("");
    compose(false);
    if (pending) onPending?.(false);
    if (place) onSelect(place);
    input.current.blur();
  }
  function keys(e) {
    if (composing || e.nativeEvent.isComposing || e.keyCode === 229) {
      e.stopPropagation();
      return;
    }
    if (e.key === "Escape" && open && !inline) {
      e.stopPropagation();
      e.preventDefault();
      close();
      if (!pending) input.current.blur();
    } else if (
      open &&
      browsing &&
      directory?.length &&
      ["PageUp", "PageDown"].includes(e.key)
    ) {
      e.preventDefault();
      const count = directory.length;
      chooseGroup((group + (e.key === "PageDown" ? 1 : count - 1)) % count);
    } else if (
      e.key === "ArrowUp" ||
      e.key === "ArrowDown" ||
      (desktop &&
        active >= 0 &&
        (e.key === "ArrowLeft" || e.key === "ArrowRight"))
    ) {
      e.preventDefault();
      setOpen(true);
      const n = items.length;
      if (desktop && n && active >= 0) {
        if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
          setActive((active + (e.key === "ArrowRight" ? 1 : n - 1)) % n);
          return;
        }
        const cells = [...popup.current.querySelectorAll(".cityOption")];
        const here = cells[active];
        const scan = e.key === "ArrowDown" ? cells : cells.toReversed();
        const next =
          scan.find((cell) =>
            e.key === "ArrowDown"
              ? cell.offsetTop > here.offsetTop
              : cell.offsetTop < here.offsetTop,
          ) || scan[0];
        const target = cells
          .filter((cell) => cell.offsetTop === next.offsetTop)
          .reduce((a, b) =>
            Math.abs(a.offsetLeft - here.offsetLeft) <=
            Math.abs(b.offsetLeft - here.offsetLeft)
              ? a
              : b,
          );
        setActive(cells.indexOf(target));
        return;
      }
      if (n)
        setActive(
          e.key === "ArrowDown"
            ? (active + 1) % n
            : active <= 0
              ? n - 1
              : active - 1,
        );
    } else if (e.key === "Enter") {
      e.preventDefault();
      e.stopPropagation();
      if (!open) setOpen(true);
      else if (items[active]) commit(items[active]);
      else if (pending && items.length === 1) commit(items[0]);
      else if (items.length) setActive(0);
    }
  }
  const showWarning = pending && !open;
  const renderList = (list) =>
    inline ? list : createPortal(list, document.body);
  const option = (place, i) => {
    // Old presets round city centres. The directory lists unique names,
    // while search can return several districts with the same name.
    const selected =
      city === place.city &&
      ((value?.lat === place.lat && value?.lon === place.lon) ||
        (inline &&
          browsing &&
          (!value.region || value.region === place.region)));
    return (
      <button
        type="button"
        key={[place.lat, place.lon, i].join(":")}
        id={id + "-city-" + i}
        role="option"
        aria-selected={selected}
        tabIndex={-1}
        title={place.region ? place.city + " · " + place.region : place.city}
        className={"cityOption" + (i === active ? " cityActive" : "")}
        onClick={() => commit(place)}
      >
        <span>{place.city}</span>
        {!browsing && place.region && <small>{place.region}</small>}
        {selected && <Check size={15} aria-hidden />}
      </button>
    );
  };
  return (
    <div
      className={
        inline
          ? "cityPicker"
          : "field cityPicker" + (desktop ? " placesField" : "")
      }
    >
      {!inline && <label htmlFor={id}>城市</label>}
      <div
        ref={field}
        className="cityInput"
        data-invalid={showWarning}
        onClick={(e) => {
          if (!e.target.closest("button")) openList();
        }}
      >
        {open ? (
          <Search size={16} aria-hidden />
        ) : (
          <MapPin size={16} aria-hidden />
        )}
        <input
          id={id}
          ref={input}
          autoFocus={inline && !phoneCard}
          aria-label="搜索城市"
          role="combobox"
          aria-expanded={open}
          aria-autocomplete="list"
          aria-controls={open ? id + "-list" : undefined}
          aria-activedescendant={activeId}
          aria-invalid={showWarning}
          aria-describedby={!inline && pending ? id + "-warning" : undefined}
          autoComplete="off"
          autoCapitalize="none"
          spellCheck={false}
          maxLength={80}
          value={open || pending ? draft : city}
          placeholder={
            phoneCard
              ? "搜索城市或拼音"
              : inline
                ? "搜索城市，支持中文或拼音"
                : "中文或拼音"
          }
          onFocus={() => {
            stopLocating();
            setOpen(true);
          }}
          onBlur={inline ? undefined : close}
          onChange={(e) => edit(e.target.value)}
          onKeyDown={keys}
          onCompositionStart={() => compose(true)}
          onCompositionEnd={() => compose(false)}
        />
        {!open && !pending && value?.region && (
          <span className="cityRegion" title={value.region}>
            {value.region}
          </span>
        )}
        {open && pending && (
          <button
            type="button"
            aria-label="清空搜索"
            tabIndex={-1}
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => edit("")}
          >
            <X size={15} />
          </button>
        )}
        {!inline && (
          <button
            type="button"
            tabIndex={-1}
            aria-label={open ? "收起城市列表" : "打开城市列表"}
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => (open ? input.current.blur() : openList())}
          >
            <ChevronDown size={17} className={open ? "cityUp" : ""} />
          </button>
        )}
      </div>
      {desktop && (!inline || phoneCard) && (
        <button
          type="button"
          className="pill locateCity"
          disabled={locating}
          title="浏览器定位，只匹配附近的城市或区县"
          aria-label="浏览器定位"
          onClick={locateCity}
        >
          <LocateFixed size={15} />
          {locating ? "定位中…" : "定位"}
        </button>
      )}
      {desktop && locationNote && (
        <small role="status" className="locationNote">
          {locationNote}
        </small>
      )}
      {/* Keep this row mounted on blur. Moving the centred dialog between
          pointer-down and click would make its close button miss the click. */}
      {pending && !inline && (
        <div className="cityWarning" id={id + "-warning"} role="status">
          <span>{warning}</span>
          <button type="button" onClick={() => commit(null)}>
            {city ? "恢复" + city : "取消搜索"}
          </button>
        </div>
      )}
      {open &&
        renderList(
          <div
            ref={popup}
            className={
              inline
                ? "cityChoices"
                : "cityPopup" + (desktop ? " placesPopup" : "")
            }
            onMouseDown={(e) => e.preventDefault()}
          >
            {browsing && directory?.[0]?.label ? (
              <div className="cityLetters" role="group" aria-label="城市首字母">
                {directory.map(({ label }, index) => (
                  <button
                    key={label}
                    type="button"
                    tabIndex={-1}
                    aria-pressed={group === index}
                    onClick={() => chooseGroup(index)}
                  >
                    {label}
                  </button>
                ))}
              </div>
            ) : (
              <div className="cityHeading" aria-live="polite">
                {q ? "搜索结果" : "热门城市"}
                {city && <span>已选 · {city}</span>}
              </div>
            )}
            <div
              role="listbox"
              aria-label={
                q ? "城市搜索结果" : (current?.label || "热门") + "城市"
              }
              id={id + "-list"}
              aria-busy={!current}
              key={q || group}
            >
              {current?.rows ? (
                current.rows.map(({ letter, cities }) => (
                  <div
                    className="cityLetterRow"
                    key={letter}
                    role="group"
                    aria-label={letter}
                  >
                    <b aria-hidden="true">{letter}</b>
                    <div>
                      {cities.map((place) =>
                        option(place, items.indexOf(place)),
                      )}
                    </div>
                  </div>
                ))
              ) : (
                <div
                  className={
                    desktop ? (q ? "cityMatches" : "cityPopular") : undefined
                  }
                >
                  {items.map(option)}
                </div>
              )}
            </div>
            {!items.length && (
              <div role="status" className="cityStatus">
                {composing ? (
                  "输入中文或拼音"
                ) : !current ? (
                  "正在查找城市…"
                ) : current.failed ? (
                  <>
                    城市查询失败
                    <button
                      type="button"
                      tabIndex={-1}
                      onClick={() => {
                        if (browsing) setDirectory(null);
                        setResult(null);
                        refresh((n) => n + 1);
                      }}
                    >
                      重试
                    </button>
                  </>
                ) : (
                  "未找到城市，请换个关键词"
                )}
              </div>
            )}
          </div>,
        )}
    </div>
  );
}
export default CityPicker;
