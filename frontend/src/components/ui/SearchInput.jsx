import { FiSearch } from 'react-icons/fi';
import { Input } from './Field';
import cx from './cx';

// A search box; `label` is its accessible name and placeholder.
const SearchInput = ({ label, value, onChange, className }) => (
    <div className={cx('relative', className)}>
        <FiSearch className="absolute start-3.5 top-1/2 -translate-y-1/2 w-4 h-4 text-gray-500 pointer-events-none" aria-hidden="true" />
        <Input type="search" aria-label={label} placeholder={label} value={value}
            onChange={(e) => onChange(e.target.value)} className="ps-10" />
    </div>
);

export default SearchInput;
