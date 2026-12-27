/** Text from outside, such as the name of a test, as one line. A line of its own could be a command to the runner or a heading in an issue. */
export const oneLine = (text, limit = 200) => text.replace(/[\p{Cc}\s]+/gu, ' ').trim().slice(0, limit);
/** The same as code, so that nothing in it is a link, a name to notify or a tag. */
export const code = (text) => `\`${oneLine(text).replaceAll('`', '\'')}\``;
