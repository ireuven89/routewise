import cx from './cx';

// First letters of the first and last word, ignoring quotes and punctuation ('בית קפה "הפינה"').
export const initialsOf = (name) => {
    const words = String(name || '').replace(/[^\p{L}\p{N}\s]/gu, '').trim().split(/\s+/).filter(Boolean);
    if (!words.length) return '?';
    const letters = words.length === 1 ? words[0][0] : words[0][0] + words[words.length - 1][0];
    return letters.toUpperCase();
};

const Avatar = ({ name, muted = false, className }) => (
    <span aria-hidden="true"
        className={cx('w-10 h-10 rounded-full flex items-center justify-center flex-shrink-0 text-xs font-bold',
            muted ? 'bg-gray-100 text-gray-600' : 'bg-brand-50 text-brand', className)}>
        {initialsOf(name)}
    </span>
);

export default Avatar;
