import { Tooltip as TooltipPrimitive } from '@base-ui/react/tooltip';
import { type ReactElement, type ReactNode, useCallback, useState } from 'react';

export function TooltipProvider({ children }: { children: ReactNode }): ReactNode {
  return (
    <TooltipPrimitive.Provider delay={40} closeDelay={0} timeout={500}>
      {children}
    </TooltipPrimitive.Provider>
  );
}

export function Tooltip({
  content,
  children,
  side = 'top',
}: {
  content: ReactNode;
  children: ReactElement;
  side?: 'top' | 'bottom' | 'left' | 'right';
}): ReactNode {
  const [container, setContainer] = useState<HTMLElement>();
  const anchorRef = useCallback((node: HTMLElement | null) => {
    setContainer(node?.closest('dialog') || undefined);
  }, []);
  return (
    <TooltipPrimitive.Root>
      <TooltipPrimitive.Trigger ref={anchorRef} render={children} delay={40} closeDelay={0} />
      <TooltipPrimitive.Portal container={container}>
        <TooltipPrimitive.Positioner
          className="rs-tooltip-positioner"
          side={side}
          sideOffset={6}
          collisionPadding={10}
        >
          <TooltipPrimitive.Popup className="rs-tooltip-popup">{content}</TooltipPrimitive.Popup>
        </TooltipPrimitive.Positioner>
      </TooltipPrimitive.Portal>
    </TooltipPrimitive.Root>
  );
}
