import { nextAfter, queued, queuedLabel } from "../../src/ui/queue";

const file = { id: "f1", name: "report.pdf", size: 10, kind: "text" } as never;

describe("prompt queue", () => {
  it("after a run that ended well, the first queued prompt is next", () => {
    const q = [queued("second", []), queued("third", [])];
    expect(nextAfter(q, true)).toEqual({ next: q[0], paused: false });
  });

  it("a stopped or failed run pauses the queue: nothing runs by itself", () => {
    const q = [queued("second", [])];
    expect(nextAfter(q, false)).toEqual({ next: null, paused: true });
  });

  it("an empty queue is neither next nor paused", () => {
    expect(nextAfter([], false)).toEqual({ next: null, paused: false });
  });

  it("each prompt gets its own id; a prompt of files only shows their names", () => {
    const a = queued("x", []);
    const b = queued("x", []);
    expect(a.id).not.toBe(b.id);
    expect(queuedLabel(queued("", [file]))).toBe("report.pdf");
  });
});
