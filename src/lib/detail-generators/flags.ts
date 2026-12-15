/**
 * Model-facing exposure of the detail generator shorthand. While false, no
 * command schema, prompt or catalogue text offers `{kind:"detail"}` to any
 * provider, so the stream expansion stays inactive and every system prompt is
 * byte-identical to the release without generators. W3-AUTHOR flips this
 * single revert constant after its live check. Server code (deterministic
 * completion) may still expand generators while this is off.
 */
export const DETAIL_GENERATORS_MODEL_FACING = false;
