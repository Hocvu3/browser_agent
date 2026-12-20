// @vitest-environment happy-dom
import { notePanel, reloadPanel, takeReopen } from "../../src/ui/reopen";

describe("panel reload after a permission", () => {
  const reload = vi.fn();
  beforeAll(() => {
    Object.defineProperty(window, "location", { value: { ...window.location, reload }, writable: true });
  });
  beforeEach(() => {
    reload.mockClear();
    sessionStorage.clear();
  });

  it("comes back to the same chat and view, once", () => {
    notePanel({ sessionId: "s_abc", busy: false });
    expect(reloadPanel("settings")).toBe(true);
    expect(reload).toHaveBeenCalledTimes(1);
    expect(takeReopen()).toEqual({ view: "settings", sessionId: "s_abc" });
    expect(takeReopen()).toBeNull();
  });

  it("never reloads while a task runs", () => {
    notePanel({ sessionId: "s_abc", busy: true });
    expect(reloadPanel("settings")).toBe(false);
    expect(reload).not.toHaveBeenCalled();
    expect(takeReopen()).toBeNull();
  });
});
