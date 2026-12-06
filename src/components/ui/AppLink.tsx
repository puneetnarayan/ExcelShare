import { forwardRef, type AnchorHTMLAttributes } from 'react';
import { useHref, type To } from 'react-router-dom';

/**
 * Every in-app link opens in a NEW tab and that tab comes to the front (the browser focuses a tab opened by a click on
 * target="_blank"). Same-origin, so the session cookie is shared. Modifier-clicks keep the browser's own behaviour.
 * Set OPEN_LINKS_IN_NEW_TAB to false to go back to same-tab navigation in one place.
 */
export const OPEN_LINKS_IN_NEW_TAB = true;

type Props = Omit<AnchorHTMLAttributes<HTMLAnchorElement>, 'href'> & { to: To; plain?: boolean };

export const AppLink = forwardRef<HTMLAnchorElement, Props>(function AppLink({ to, plain, children, onClick, ...rest }, ref) {
  const href = useHref(to);
  return (
    <a
      ref={ref}
      href={href}
      {...(OPEN_LINKS_IN_NEW_TAB ? { target: '_blank', rel: 'noopener' } : {})}
      {...(plain ? { 'data-plain': '' } : {})}
      onClick={onClick}
      {...rest}
    >
      {children}
    </a>
  );
});

export { AppLink as Link };
