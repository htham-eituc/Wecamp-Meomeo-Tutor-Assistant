/* eslint-disable react-refresh/only-export-components */
import { QueryClientProvider } from "@tanstack/react-query";
import { render as rtlRender, renderHook as rtlRenderHook, type RenderOptions, type RenderHookOptions } from "@testing-library/react";
import type { ReactElement, ReactNode } from "react";
import { createQueryClient } from "../src/lib/query-client";

export * from "@testing-library/react";

function provider(wrapper?: RenderOptions["wrapper"]) {
  const client = createQueryClient();
  client.setDefaultOptions({ ...client.getDefaultOptions(), queries: { ...client.getDefaultOptions().queries, gcTime: Infinity } });
  const Outer = wrapper;
  return function TestProvider({ children }: { children: ReactNode }) {
    return <QueryClientProvider client={client}>{Outer ? <Outer>{children}</Outer> : children}</QueryClientProvider>;
  };
}
export function render(ui: ReactElement, options: RenderOptions = {}) {
  return rtlRender(ui, { ...options, wrapper: provider(options.wrapper) });
}
export function renderHook<Result, Props>(hook: (props: Props) => Result, options: RenderHookOptions<Props> = {}) {
  return rtlRenderHook(hook, { ...options, wrapper: provider(options.wrapper) });
}
