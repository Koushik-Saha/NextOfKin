"use client";

import type { ComponentProps } from "react";
import { Btn } from "@/components/ui/Btn";
import { useOnline } from "./OnlineState";

/** A button that needs the server, so it is off while offline (Step 19: the saved card). */
export function OnlineBtn(props: ComponentProps<typeof Btn>) {
  const online = useOnline();
  return <Btn {...props} disabled={props.disabled || !online} />;
}
