// "Maple Inc." at the end of a sentence must not become "Maple Inc.."
export const beforeStop = (name: string) => String(name).replace(/\.+\s*$/, "")
