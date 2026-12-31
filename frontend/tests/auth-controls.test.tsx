import { afterEach, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { TextField } from "../src/components/ui/text-field";
import { AccountTypePicker } from "../src/components/common/account-type-picker";
import { PasswordField } from "../src/components/ui/password-field";

afterEach(cleanup);

it("waits for blur, lists every missing password criterion, and clears corrected errors", async () => {
  render(<PasswordField label="Password" autoComplete="new-password" />);
  const user = userEvent.setup();
  const input = screen.getByLabelText("Password");
  await user.type(input, "abc");
  expect(input.getAttribute("aria-invalid")).toBeNull();
  expect(screen.queryByText("Strong password")).toBeNull();
  await user.tab();
  expect(input.getAttribute("aria-invalid")).toBe("true");
  const message = document.getElementById(input.getAttribute("aria-describedby")!);
  expect(message?.textContent).toContain("at least 8 characters");
  expect(message?.textContent).toContain("an uppercase letter");
  expect(message?.textContent).toContain("a number");
  expect(message?.textContent).toContain("a special character");
  expect(message?.textContent).not.toContain("a lowercase letter");
  await user.type(input, "DEF12!");
  await user.tab();
  expect(input.getAttribute("aria-invalid")).toBeNull();
  expect(screen.queryByText(/Password needs:/)).toBeNull();
  const success = screen.getByText("Strong password").closest("p");
  expect(success?.classList.contains("pw-field__msg--success")).toBe(true);
  expect(success?.querySelector("svg")).toBeTruthy();
  await user.clear(input);
  expect(screen.queryByText("Strong password")).toBeNull();
});

it("validates an empty password after focus and blur", async () => {
  render(<PasswordField label="Password" />);
  const user = userEvent.setup();
  await user.click(screen.getByLabelText("Password"));
  await user.tab();
  expect(screen.getByText(/Password needs:/).textContent).toContain("a lowercase letter");
  expect(screen.getByLabelText("Password").getAttribute("aria-invalid")).toBe("true");
});

it("compares confirmation on blur and rechecks when the original password changes", async () => {
  function Passwords() {
    const [password, setPassword] = useState("ValidPass1!");
    return <>
      <PasswordField label="Password" value={password} onChange={(event) => setPassword(event.target.value)} />
      <PasswordField label="Confirm password" matchValue={password} />
    </>;
  }
  render(<Passwords />);
  const user = userEvent.setup();
  const confirmation = screen.getByLabelText("Confirm password");
  await user.type(confirmation, "OtherPass1!");
  expect(screen.queryByText("Passwords do not match.")).toBeNull();
  expect(screen.queryByText("Passwords match")).toBeNull();
  await user.tab();
  expect(screen.getByText("Passwords do not match.")).toBeTruthy();
  await user.clear(confirmation);
  await user.type(confirmation, "ValidPass1!");
  await user.tab();
  expect(confirmation.getAttribute("aria-invalid")).toBeNull();
  const success = screen.getByText("Passwords match").closest("p");
  expect(success?.classList.contains("pw-field__msg--success")).toBe(true);
  expect(success?.querySelector("svg")).toBeTruthy();
  await user.type(screen.getByLabelText("Password"), "2");
  expect(confirmation.getAttribute("aria-invalid")).toBe("true");
  expect(screen.getByText("Passwords do not match.")).toBeTruthy();
  expect(screen.queryByText("Passwords match")).toBeNull();
});

it("preserves caller events and password visibility while validating", async () => {
  const blur = vi.fn();
  const change = vi.fn();
  render(<PasswordField label="Password" onBlur={blur} onChange={change} />);
  const user = userEvent.setup();
  await user.type(screen.getByLabelText("Password"), "short");
  await user.click(screen.getByRole("button", { name: "Show password" }));
  expect(screen.getByLabelText("Password")).toHaveProperty("type", "text");
  expect(screen.getByText(/Password needs:/)).toBeTruthy();
  expect(blur).toHaveBeenCalledTimes(1);
  expect(change).toHaveBeenCalledTimes(5);
});

it("always shows password controls and toggles without submitting or losing the value", async () => {
  const submit = vi.fn((event) => event.preventDefault());
  render(<form onSubmit={submit}>
    <TextField label="Password" type="password" />
    <TextField label="Confirm password" type="password" />
  </form>);
  const user = userEvent.setup();
  const input = screen.getByLabelText("Password");
  expect(screen.getByRole("button", { name: "Show password", exact: true })).toBeTruthy();
  expect(screen.getByRole("button", { name: "Show confirm password" })).toBeTruthy();
  await user.type(input, "Password1!");
  await user.click(screen.getByRole("button", { name: "Show password", exact: true }));
  expect(input).toHaveProperty("type", "text");
  expect(input).toHaveProperty("value", "Password1!");
  expect(screen.getByLabelText("Confirm password")).toHaveProperty("type", "password");
  await user.click(screen.getByRole("button", { name: "Hide password", exact: true }));
  expect(input).toHaveProperty("type", "password");
  expect(submit).not.toHaveBeenCalled();
});

it("offers two icon radio cards with no default role and supports keyboard selection", async () => {
  function Picker() {
    const [role, setRole] = useState("");
    return <form><AccountTypePicker value={role} onChange={setRole} /></form>;
  }
  render(<Picker />);
  const radios = screen.getAllByRole("radio");
  expect(radios).toHaveLength(2);
  for (const radio of radios) {
    expect(radio).toHaveProperty("checked", false);
    expect(radio).toHaveProperty("required", true);
    expect(radio.closest("label")?.querySelector("svg")).toBeTruthy();
  }
  const user = userEvent.setup();
  await user.click(screen.getByRole("radio", { name: /^Tutor/ }));
  expect(radios[0]).toHaveProperty("checked", true);
  await user.keyboard("{ArrowRight}");
  expect(radios[1]).toHaveProperty("checked", true);
  expect(radios[0]).toHaveProperty("checked", false);
});

it("keeps the radio-group legend wrapper separate from the options grid", () => {
  render(<AccountTypePicker value="" onChange={() => {}} />);
  const fieldset = screen.getByRole("group", { name: "Choose your account type" });
  const legendLabel = fieldset.querySelector(".pw-label");
  const wrapper = fieldset.querySelector(".pw-radio-group");
  const options = fieldset.querySelector(".pw-radios");

  expect(legendLabel?.textContent).toBe("Choose your account type");
  expect(wrapper).toBeTruthy();
  expect(options).toBeTruthy();
  expect(wrapper).not.toBe(options);
  expect(wrapper?.contains(options)).toBe(true);
  expect(wrapper?.classList.contains("pw-radios")).toBe(false);
});
