import { useLayoutEffect, useRef, useState } from "react";

export function SettingsNavigation({ groups, section, activeLabel, initialOpen, initialGroup }) {
  const [query, setQuery] = useState("");
  const navigation = useRef(null);
  const initial = useRef(true);
  const term = query.trim().toLowerCase();
  const filtered = groups.map(([label, items]) => [label, items.filter(([, title]) => title.toLowerCase().includes(term))]);

  useLayoutEffect(() => {
    const visible = [...navigation.current.querySelectorAll(".settings-group:not([hidden])")];
    if (!term) {
      const current = (initial.current && visible.find(group => group.querySelector("summary").textContent === initialGroup))
        || navigation.current.querySelector('[aria-current="page"]')?.closest(".settings-group");
      if (current) current.open = true;
    } else if (!visible.some(group => group.open) && visible[0]) {
      visible[0].open = true;
    }
    initial.current = false;
  }, [term, section, initialGroup]);

  return (
    <details className="settings-section-picker" open={initialOpen}>
      <summary>Sections <strong>{activeLabel}</strong></summary>
      <nav ref={navigation} className="settings-tabs settings-group-list" aria-label="Settings sections" data-settings-navigation-react="">
        <label className="settings-section-search">Search settings
          <input type="search" value={query} placeholder="Search sections" onChange={event => setQuery(event.target.value)} />
        </label>
        <p className="muted settings-section-no-results" role="status" hidden={filtered.some(([, items]) => items.length)}>No matching sections.</p>
        {filtered.map(([label, items]) => (
          <details key={label} className="settings-group" name="settings-section-group" hidden={!items.length}>
            <summary>{label}</summary>
            {items.map(([id, title]) => (
              <button key={id} type="button" className={`settings-tab${id === section ? " is-active" : ""}`}
                aria-current={id === section ? "page" : undefined} data-action="organization-section" data-section={id}>{title}</button>
            ))}
          </details>
        ))}
      </nav>
    </details>
  );
}
