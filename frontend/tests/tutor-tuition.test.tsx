import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it } from "vitest";
import { formatVND } from "../src/lib/format";
import { TuitionPage } from "../src/pages/tutor/tuition";

afterEach(cleanup);

function renderTuition() {
  render(<MemoryRouter><TuitionPage /></MemoryRouter>);
}

describe("Tutor tuition preview", () => {
  it("requires an adjustment reason and issues an itemized demo bill", () => {
    renderTuition();
    fireEvent.click(screen.getByRole("button", { name: "Generate bills" }));
    let dialog = within(screen.getByRole("dialog"));
    fireEvent.change(dialog.getByLabelText("Class"), { target: { value: "workshop" } });
    fireEvent.click(dialog.getByRole("button", { name: "Preview charges" }));
    dialog = within(screen.getByRole("dialog"));
    fireEvent.change(dialog.getByLabelText(/Adjustment for/), { target: { value: "-50000" } });
    expect(dialog.getByRole<HTMLButtonElement>("button", { name: "Issue bill" }).disabled).toBe(true);
    fireEvent.change(dialog.getByLabelText("Adjustment description"), { target: { value: "Workshop discount" } });
    expect(dialog.getByText(formatVND(300000))).toBeTruthy();
    fireEvent.click(dialog.getByRole("button", { name: "Issue bill" }));
    expect(screen.getByText("1 demo bill issued.")).toBeTruthy();
  });

  it("shows full payment in history and prevents further changes to the bill", () => {
    renderTuition();
    fireEvent.click(screen.getByRole("button", { name: /View BILL-0034/ }));
    let dialog = within(screen.getByRole("dialog"));
    fireEvent.click(dialog.getByRole("button", { name: "Record payment" }));
    dialog = within(screen.getByRole("dialog", { name: "Record payment" }));
    fireEvent.click(dialog.getByLabelText("Date received"));
    const calendar = within(screen.getByRole("dialog", { name: "Choose date" }));
    expect(calendar.getByRole("columnheader", { name: "Mon" })).toBeTruthy();
    fireEvent.click(calendar.getByRole("button", { pressed: true }));
    expect(dialog.getByLabelText<HTMLInputElement>("Full payment amount").value).toBe(formatVND(750000));
    fireEvent.click(dialog.getByRole("button", { name: "Save payment" }));
    fireEvent.click(screen.getByRole("tab", { name: "Payment history" }));
    fireEvent.click(screen.getByRole("button", { name: /View BILL-0034/ }));
    dialog = within(screen.getByRole("dialog"));
    expect(dialog.queryByRole("button", { name: "Record payment" })).toBeNull();
    expect(dialog.queryByRole("button", { name: "Void bill" })).toBeNull();
  });

  it("requires a void reason and allows the same tuition charge to be previewed again", () => {
    renderTuition();
    fireEvent.click(screen.getByRole("button", { name: /View BILL-0034/ }));
    let dialog = within(screen.getByRole("dialog"));
    fireEvent.click(dialog.getByRole("button", { name: "Void bill" }));
    dialog = within(screen.getByRole("dialog", { name: "Void bill" }));
    expect(dialog.getByRole<HTMLButtonElement>("button", { name: "Confirm void" }).disabled).toBe(true);
    fireEvent.change(dialog.getByLabelText("Reason for voiding"), { target: { value: "Correct the amount" } });
    fireEvent.click(dialog.getByRole("button", { name: "Confirm void" }));
    fireEvent.click(screen.getByRole("button", { name: "Generate bills" }));
    fireEvent.change(within(screen.getByRole("dialog")).getByLabelText("Student"), { target: { value: "Nguyễn Minh An" } });
    fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Preview charges" }));
    expect(within(screen.getByRole("dialog")).getByText("Monthly tuition")).toBeTruthy();
  });

  it("explains excluded charges and preserves the bill list page after closing a drawer", () => {
    renderTuition();
    expect(screen.getByText("1–10 of 34")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Page 2" }));
    fireEvent.click(screen.getAllByRole("button", { name: /^View BILL-/ })[0]);
    const drawer = within(screen.getByRole("dialog"));
    fireEvent.click(drawer.getByRole("button", { name: "Close", exact: true }));
    expect(screen.getByText("11–20 of 34")).toBeTruthy();

    fireEvent.change(screen.getByLabelText("Search"), { target: { value: "BILL-0034" } });
    expect(screen.getByText("1–1 of 1")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Generate bills" }));
    const preview = within(screen.getByRole("dialog"));
    fireEvent.change(preview.getByLabelText("Class"), { target: { value: "english" } });
    fireEvent.click(preview.getByRole("button", { name: "Preview charges" }));
    expect(preview.getByText("Excused absences are excluded")).toBeTruthy();
    expect(preview.getByText("Covered by one prepaid session")).toBeTruthy();
    expect(preview.getByText("Included make-up lesson")).toBeTruthy();
  });

  it("filters by a month selected with the calendar's year navigation", () => {
    renderTuition();
    fireEvent.click(screen.getByLabelText("Billing month"));
    const picker = within(screen.getByRole("dialog", { name: "Choose month" }));
    fireEvent.click(picker.getByRole("button", { name: "Next year" }));
    const months = picker.getByRole("group", { name: /^Months in / });
    fireEvent.click(within(months).getAllByRole("button")[0]);
    expect(screen.queryByRole("dialog", { name: "Choose month" })).toBeNull();
    expect(screen.getByText("No matching bills")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Clear month filter" }));
    expect(screen.getByText("1–10 of 34")).toBeTruthy();
  });

  it("uses a directly selected leap-year month as the billing period", () => {
    renderTuition();
    fireEvent.click(screen.getByRole("button", { name: "Generate bills" }));
    const generate = within(screen.getByRole("dialog", { name: "Generate bills" }));
    fireEvent.click(generate.getByLabelText("Billing month"));
    const picker = within(screen.getByRole("dialog", { name: "Choose month" }));
    fireEvent.change(picker.getByLabelText("Year"), { target: { value: "2024" } });
    const months = within(picker.getByRole("group", { name: "Months in 2024" }));
    expect(months.getAllByRole("button")).toHaveLength(12);
    const january = months.getByRole("button", { name: "January 2024" });
    january.focus();
    fireEvent.keyDown(january, { key: "ArrowRight" });
    const february = months.getByRole("button", { name: "February 2024" });
    expect(document.activeElement).toBe(february);
    fireEvent.keyDown(february, { key: "Enter" });
    expect(screen.queryByRole("dialog", { name: "Choose month" })).toBeNull();
    expect(generate.getByLabelText("Billing month").textContent).toBe("February 2024");
    fireEvent.click(generate.getByRole("button", { name: "Preview charges" }));
    expect(generate.getAllByText("01/02/2024 – 29/02/2024")).toHaveLength(2);
  });

  it("blocks an adjustment that would make prepaid sessions negative", () => {
    renderTuition();
    fireEvent.click(screen.getByRole("tab", { name: "Prepaid sessions" }));
    fireEvent.click(screen.getByRole("button", { name: "Adjust balance" }));
    const dialog = within(screen.getByRole("dialog"));
    fireEvent.change(dialog.getByLabelText("Entry type"), { target: { value: "adjustment" } });
    fireEvent.change(dialog.getByLabelText("Sessions"), { target: { value: "-3" } });
    expect(dialog.getByText("The balance cannot go below zero.")).toBeTruthy();
    expect(dialog.getByRole<HTMLButtonElement>("button", { name: "Save entry" }).disabled).toBe(true);
  });
});
