import React, { useState, useEffect, useRef } from "react";
import { RefreshCw } from "lucide-react";
import { quotes, nextQuote } from "./quotes";

const storageKey = "cuesky:quote-index";

export default function QuoteFooter({ visible }) {
  const [index, setIndex] = useState(null);
  const last = useRef(null);
  const day = useRef("");

  function change() {
    const now = new Date();
    let previous = last.current;
    if (previous === null) {
      try {
        previous = Number.parseInt(sessionStorage.getItem(storageKey), 10);
      } catch {
        /* Storage is optional. */
      }
    }
    last.current = nextQuote(previous, now);
    day.current = now.toDateString();
    setIndex(last.current);
    try {
      sessionStorage.setItem(storageKey, String(last.current));
    } catch {
      /* Manual refresh still works within this page. */
    }
  }

  useEffect(() => {
    if (!visible) return;
    const checkDay = () => {
      if (day.current !== new Date().toDateString()) change();
    };
    checkDay();
    const timer = setInterval(checkDay, 30000);
    document.addEventListener("visibilitychange", checkDay);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", checkDay);
    };
  }, [visible]);

  if (!visible || index === null) return null;
  const [line, author, work] = quotes[index];
  return (
    <footer className="dailyQuote" aria-label="每日一言">
      <div aria-live="polite" aria-atomic="true">
        <div className="quoteText" key={index}>
          <span>{line}</span>
          <cite>
            {author}《{work}》
          </cite>
        </div>
      </div>
      <button type="button" onClick={change} aria-label="换一句" title="换一句">
        <RefreshCw size={17} strokeWidth={1.75} />
      </button>
    </footer>
  );
}
