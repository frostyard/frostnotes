// The base view picker uses view indexes, even when names are absent.
import { fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { ViewSwitcher } from "./ViewSwitcher";

describe("ViewSwitcher", () => {
  it("labels unnamed and unsupported views and reports the chosen index", () => {
    const onSelect = vi.fn();
    render(
      <ViewSwitcher
        views={[
          { name: "", type: "table" },
          { name: "Board", type: "kanban" },
        ]}
        selected={0}
        onSelect={onSelect}
      />,
    );
    const select = screen.getByRole<HTMLSelectElement>("combobox", { name: "View" });
    expect(
      within(select)
        .getAllByRole("option")
        .map((option) => option.textContent),
    ).toEqual(["Untitled view", "Board (kanban)"]);
    expect(select.value).toBe("0");
    fireEvent.change(select, { target: { value: "1" } });
    expect(onSelect).toHaveBeenCalledExactlyOnceWith(1);
  });

  it("renders nothing when there are no views", () => {
    const { container } = render(<ViewSwitcher views={[]} selected={0} onSelect={vi.fn()} />);
    expect(container.childNodes).toHaveLength(0);
  });
});
