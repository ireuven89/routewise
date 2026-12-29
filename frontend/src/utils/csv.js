// CSV for Excel: the BOM makes it read Hebrew correctly.
const BOM = '\uFEFF';

const cell = (value) => {
    let s = String(value ?? '');
    // Names are typed by users: a leading = + - @ would run as a formula in Excel.
    if (typeof value !== 'number' && /^[=+\-@\t\r]/.test(s)) s = `'${s}`;
    return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

export const toCsv = (rows) => BOM + rows.map((r) => r.map(cell).join(',')).join('\r\n');

export const downloadCsv = (filename, rows) => {
    const url = URL.createObjectURL(new Blob([toCsv(rows)], { type: 'text/csv;charset=utf-8' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    // Some browsers start the download after click() returns.
    setTimeout(() => URL.revokeObjectURL(url), 1000);
};
