const random = () => Math.random().toString(36).slice(2).padEnd(10, '0');

// submitKey(payload) returns the same key while the content is the same, so sending a form
// again after a lost reply doesn't post it twice. Changed content gets a new key.
export const createSubmitKey = () => {
  let last = {};
  return (payload) => {
    const content = JSON.stringify(payload);
    if (last.content !== content) last = { content, key: `${Date.now().toString(36)}-${random()}-${random()}` };
    return last.key;
  };
};
