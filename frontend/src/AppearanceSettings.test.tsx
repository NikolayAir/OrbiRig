import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";

import { AppearanceSettings } from "./AppearanceSettings";

const root = document.documentElement;

afterEach(() => {
  cleanup();
  localStorage.clear();
  delete root.dataset.theme;
  delete root.dataset.themePreference;
  delete root.dataset.textSize;
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it("starts from the theme selected before React rendered", () => {
  root.dataset.themePreference = "night";
  render(<AppearanceSettings />);

  expect(screen.getByRole("button", { name: /^Colour theme:/ })).toHaveAccessibleName("Colour theme: Night");
  expect(root).toHaveAttribute("data-theme", "night");
});

it("removes the System listener on explicit selection and on unmount", () => {
  const system = Object.assign(new EventTarget(), { matches: false });
  vi.stubGlobal("matchMedia", () => system);
  const removeListener = vi.spyOn(system, "removeEventListener");
  const { unmount } = render(<AppearanceSettings />);
  const theme = screen.getByRole("button", { name: /^Colour theme:/ });

  fireEvent.click(theme);
  expect(theme).toHaveAccessibleName("Colour theme: Day");
  expect(theme).toHaveAccessibleDescription("Switch to Night.");
  expect(theme).toHaveAttribute("title", "Colour theme: Day. Switch to Night.");
  fireEvent.click(theme);
  expect(localStorage.getItem("orbirig-color-theme")).toBe("night");
  expect(removeListener).toHaveBeenCalledTimes(1);

  fireEvent.click(theme);
  expect(theme).toHaveAccessibleName("Colour theme: System");
  unmount();
  expect(removeListener).toHaveBeenCalledTimes(2);
});

it("applies a new theme even when saving fails", () => {
  vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
    throw new DOMException("Storage denied", "SecurityError");
  });

  render(<AppearanceSettings />);
  fireEvent.click(screen.getByRole("button", { name: "Colour theme: System" }));

  expect(root).toHaveAttribute("data-theme", "day");
});

it("defaults to Medium and saves a new text size without changing the theme", () => {
  root.dataset.themePreference = "night";
  root.dataset.textSize = "invalid";
  render(<AppearanceSettings />);
  const size = screen.getByRole("combobox", { name: "Text size" });

  expect(size).toHaveValue("medium");
  fireEvent.change(size, { target: { value: "small" } });

  expect(localStorage.getItem("orbirig-text-size")).toBe("small");
  expect(root).toHaveAttribute("data-text-size", "small");
  expect(root).toHaveAttribute("data-theme", "night");
});
