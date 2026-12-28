import LanguageToggle from './LanguageToggle';

// Brand bar for the customer-facing pages (find a provider, follow a request).
const PublicHeader = ({ children }) => (
    <header className="max-w-5xl mx-auto px-4 sm:px-6 py-3 sm:py-4 flex items-center justify-between gap-3">
        <span className="text-xl font-bold text-white tracking-tight" dir="ltr">RouteWise</span>
        <div className="flex items-center gap-1 sm:gap-3">
            {children}
            <LanguageToggle inverted />
        </div>
    </header>
);

export default PublicHeader;
