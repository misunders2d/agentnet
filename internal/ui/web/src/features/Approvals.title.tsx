// The screen title of OKs and Agents (data-part screen-title), with the same highlighter stripe as
// the chat list's (--an-title-stripe; an overlay may make it transparent).
// It takes focus only from code (tabIndex -1), for when what had it is gone.
import { forwardRef } from "react";

const stripe = "relative z-0 after:absolute after:-left-1 after:-right-1.5 after:bottom-0.5 after:-z-10 after:h-[38%] after:-rotate-[1.5deg] after:rounded after:bg-title-stripe after:content-['']";

export const ScreenTitle = forwardRef<HTMLHeadingElement, { children: string }>(function ScreenTitle({ children }, ref) {
  return <h1 ref={ref} tabIndex={-1} data-part="screen-title" className="font-display text-[28px] font-extrabold leading-none tracking-[-0.02em]"><span className={stripe}>{children}</span></h1>;
});
