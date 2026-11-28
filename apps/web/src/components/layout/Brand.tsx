import { PRODUCT_NAME } from '@toprock/shared';
import { api } from '../../lib/api';
import { cx } from '../ui';

/** The product's own mark and name, for pages shown before sign-in. */
export function ProductLogo({ className, size = 'md', tone = 'dark' }: { className?: string; size?: 'sm' | 'md' | 'lg'; tone?: 'dark' | 'light' }) {
  const box = size === 'lg' ? 'h-14 w-14' : size === 'sm' ? 'h-8 w-8' : 'h-11 w-11';
  const text = size === 'lg' ? 'text-2xl' : size === 'sm' ? 'text-base' : 'text-xl';
  return (
    <span className={cx('inline-flex items-center gap-2.5', className)} translate="no">
      <img src="/brand/mark.svg" alt="" className={box} />
      <span className={cx('font-semibold tracking-tight', text, tone === 'dark' ? 'text-navy-900' : 'text-white')}>{PRODUCT_NAME}</span>
    </span>
  );
}

/** Where the company's uploaded logo is served; `version` changes when the logo does. */
export const companyLogoUrl = (version: number) => api.url('/admin/settings/logo', { v: String(version) });

/** The signed-in company: its uploaded logo, else the product mark with the company's name. */
export function CompanyLogo({ org, compact }: { org: { name: string; logoVersion?: number | null }; compact?: boolean }) {
  if (org.logoVersion) {
    return <img src={companyLogoUrl(org.logoVersion)} alt={org.name} className={compact ? 'h-9 w-9 object-contain' : 'h-14 max-w-[176px] object-contain'} />;
  }
  if (compact) return <img src="/brand/mark.svg" alt={org.name} className="h-9 w-9" />;
  return (
    <span className="flex min-w-0 items-center gap-2" translate="no">
      <img src="/brand/mark.svg" alt="" className="h-9 w-9 shrink-0" />
      <span className="min-w-0">
        <span className="block truncate text-sm font-semibold leading-tight text-navy-900">{org.name}</span>
        <span className="block text-[11px] leading-tight text-muted">{PRODUCT_NAME}</span>
      </span>
    </span>
  );
}
