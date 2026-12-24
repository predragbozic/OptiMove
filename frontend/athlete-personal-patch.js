// Allow only these seven controls. A hidden field or another form must not set identity or permissions.
export function personalPatch(form) {
  const patch = {};
  for (const key of ["firstName","lastName","birthDate","phone","country","city","imageUrl"]) {
    const input = form.elements.namedItem(key);
    if (!input) continue;
    const value = input.value.trim();
    const before = input.defaultValue.trim();
    if (value === before) continue;
    patch[key] = value;
    if (key === "birthDate") patch.expectedBirthDate = before;
  }
  return patch;
}

export function resolveDateConflict(form, error, current) {
  const input = form.elements.namedItem("birthDate");
  const submit = form.querySelector("button[type='submit']");
  const draft = input.value;
  error.textContent = "Date of birth changed. Current date: " + (current || "empty") +
    ". Your entry: " + (draft || "empty") + ". Choose a date and save again. ";
  for (const [label,value] of [["Use current date",current],["Keep my edit",draft]]) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "plain-button";
    button.textContent = label;
    button.onclick = () => {
      input.defaultValue = current;
      input.value = value;
      submit.disabled = false;
      error.textContent = "";
      input.focus();
    };
    error.append(button);
  }
  error.querySelector("button").focus();
}
