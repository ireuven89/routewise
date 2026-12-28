import { forwardRef } from 'react';
import cx from './cx';

const VARIANTS = {
    // Saves, submits, the next step of a flow.
    primary: 'bg-brand text-white hover:bg-brand-800 disabled:bg-brand/50',
    // The single "create" action of a page header.
    accent: 'bg-accent-600 text-white hover:bg-accent-700 disabled:bg-accent-600/50',
    secondary: 'bg-white text-gray-700 border border-gray-300 hover:bg-gray-50 disabled:text-gray-400',
    danger: 'bg-danger text-white hover:bg-danger-700 disabled:bg-danger/50',
    success: 'bg-success-700 text-white hover:bg-success-800 disabled:bg-success-700/50',
    ghost: 'bg-transparent text-brand hover:bg-brand-50 disabled:text-gray-400',
    'ghost-danger': 'bg-transparent text-danger hover:bg-danger-50 disabled:text-gray-400',
};

// Taller on phones, so every button is an easy tap target.
const SIZES = {
    sm: 'h-11 sm:h-9 px-3.5 sm:px-3 text-sm gap-1.5 rounded-lg',
    md: 'h-11 sm:h-10 px-4 text-sm gap-2 rounded-xl',
    lg: 'h-12 px-5 text-base gap-2 rounded-xl',
};

// The same look for elements that must stay links: <Link className={buttonClass('primary')}>.
export const buttonClass = (variant = 'primary', size = 'md', className) => cx(
    'inline-flex items-center justify-center font-semibold whitespace-nowrap transition-colors',
    'focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-500 focus-visible:ring-offset-2',
    'disabled:cursor-not-allowed',
    VARIANTS[variant] || VARIANTS.primary,
    SIZES[size] || SIZES.md,
    className,
);

const Button = forwardRef(({
    variant = 'primary', size = 'md', type = 'button', loading = false, block = false,
    className, disabled, children, ...rest
}, ref) => (
    <button
        ref={ref}
        type={type}
        disabled={disabled || loading}
        aria-busy={loading || undefined}
        className={buttonClass(variant, size, cx(block && 'w-full', className))}
        {...rest}
    >
        {loading && (
            <span className="inline-block w-3.5 h-3.5 rounded-full border-2 border-current border-e-transparent animate-spin" aria-hidden="true" />
        )}
        {children}
    </button>
));

Button.displayName = 'Button';
export default Button;
