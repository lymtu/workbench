// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { onTestFinished, afterEach, expect, it, vi } from "vitest";
import { SelectField } from "./select";

const options = [
  { value: "", label: "继承" },
  { value: "v", label: "指定" },
  { value: "locked", label: "不可用", disabled: true },
];

afterEach(cleanup);

it("空字符串也是可选配置值，键盘选择时还原原值", async () => {
  // jsdom 不实现 Radix 聚焦选项时调用的滚动 API。
  HTMLElement.prototype.scrollIntoView = vi.fn();
  onTestFinished(() => {
    Reflect.deleteProperty(HTMLElement.prototype, "scrollIntoView");
  });
  const onValueChange = vi.fn();
  const { rerender } = render(
    <SelectField
      aria-label="模式"
      options={options}
      value="v"
      onValueChange={onValueChange}
    />,
  );
  const trigger = screen.getByRole("combobox", { name: "模式" });
  expect(trigger.textContent).toBe("指定");
  fireEvent.keyDown(trigger, { key: "Enter" });
  const disabled = await screen.findByRole("option", { name: "不可用" });
  fireEvent.keyDown(disabled, { key: "Enter" });
  expect(onValueChange).not.toHaveBeenCalled();
  fireEvent.keyDown(screen.getByRole("option", { name: "继承" }), {
    key: "Enter",
  });
  expect(onValueChange).toHaveBeenCalledExactlyOnceWith("");
  rerender(
    <SelectField
      aria-label="模式"
      options={options}
      value=""
      onValueChange={onValueChange}
    />,
  );
  expect(trigger.textContent).toBe("继承");
});

it("没有匹配项时仅显示占位符，保持外部配置", () => {
  const onValueChange = vi.fn();
  render(
    <SelectField
      aria-label="模式"
      options={options}
      value="missing"
      placeholder="请选择"
      disabled
      onValueChange={onValueChange}
    />,
  );
  const trigger = screen.getByRole("combobox", { name: "模式" });
  expect(trigger.textContent).toBe("请选择");
  expect(trigger.hasAttribute("disabled")).toBe(true);
  expect(onValueChange).not.toHaveBeenCalled();
});
