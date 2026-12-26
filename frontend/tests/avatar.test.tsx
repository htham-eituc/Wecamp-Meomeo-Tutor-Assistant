import { afterEach, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { Avatar } from "../src/components/ui/avatar";

vi.mock("../src/services/storage-service", () => ({
  getImageSources: (_bucket: string, path: string) => ({ src: `https://cdn.test/${path}`, srcSet: `https://cdn.test/${path}?small 100w, https://cdn.test/${path}?large 200w` }),
}));
afterEach(cleanup);

it("shows initials when there is no saved picture", () => {
  render(<Avatar name="An Nguyen" avatarPath={null} />);
  expect(screen.getByRole("img", { name: "An Nguyen" }).textContent).toBe("AN");
  expect(document.querySelector("img")).toBeNull();
});

it("uses image variants, falls back after an error, and recovers for a changed picture", () => {
  const { rerender } = render(<Avatar name="An Nguyen" avatarPath="an/first.webp" />);
  const image = document.querySelector("img")!;
  expect(image.getAttribute("src")).toBe("https://cdn.test/an/first.webp");
  expect(image.getAttribute("srcset")).toContain("200w");
  expect(image.getAttribute("sizes")).toBe("36px");
  fireEvent.error(image);
  expect(document.querySelector("img")).toBeNull();
  expect(screen.getByRole("img").textContent).toBe("AN");
  rerender(<Avatar name="An Nguyen" avatarPath="an/second.webp" />);
  expect(document.querySelector("img")?.getAttribute("src")).toBe("https://cdn.test/an/second.webp");
  rerender(<Avatar name="An Nguyen" avatarPath={null} />);
  expect(document.querySelector("img")).toBeNull();
});
