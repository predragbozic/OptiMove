import React, { useState } from "react";

export function DataConfigSearch({ onSearch }) {
  const [query, setQuery] = useState("");
  return (
    <div className="dc-search">
      <label htmlFor="dc-section-search">Find a configuration section</label>
      <input id="dc-section-search" type="search" placeholder="Search variables, sources, targets…" value={query}
        onChange={(event) => {
          setQuery(event.target.value);
          onSearch(event.target.value);
        }} />
    </div>
  );
}
