import React from "react";

const sections = [
  ["manage-user-access", "Roles and access"],
  ["manage-user-resources", "Profile and resources"],
  ["manage-user-login", "Login settings"],
];

export function ManageAccountNavigation() {
  function openSection(event, id) {
    const dialog = event.currentTarget.closest(".manage-user-account");
    const heading = dialog.querySelector(`#${id}`);
    const header = dialog.querySelector(".manage-user-header");
    const offset = heading.getBoundingClientRect().top - header.getBoundingClientRect().bottom;
    heading.focus({ preventScroll: true });
    dialog.scrollTop += offset - 12;
  }

  return <nav className="manage-user-navigation" aria-label="Manage account sections">
    {sections.map(([id, label]) => <button key={id} className="plain-button"
      type="button" onClick={event => openSection(event, id)}>{label}</button>)}
  </nav>;
}
