// Page title (with an optional count and subtitle) and the page's one primary action.
const PageHeader = ({ title, count, subtitle, action, children }) => (
    <div className="mb-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="min-w-0">
                <div className="flex items-center gap-2.5">
                    <h1 className="text-2xl font-bold text-gray-900">{title}</h1>
                    {count != null && (
                        <span className="text-sm font-semibold text-gray-500 bg-gray-100 px-2.5 py-0.5 rounded-full tabular-nums">
                            {count}
                        </span>
                    )}
                </div>
                {subtitle && <p className="text-sm text-gray-500 mt-1">{subtitle}</p>}
            </div>
            {action && <div className="flex-shrink-0">{action}</div>}
        </div>
        {children && <div className="mt-4">{children}</div>}
    </div>
);

export default PageHeader;
