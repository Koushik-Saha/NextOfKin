type Options = {
  httpOnly?: boolean;
  secure?: boolean;
  sameSite?: string;
  path?: string;
  maxAge?: number;
};

const CHILD = "nextofkin_session";
const SENIOR = "nextofkin_senior";

/** Stands in for next/headers cookies(), which only exists inside a running Next server. */
export const jar = {
  values: {} as Record<string, string | undefined>,
  options: undefined as Options | undefined,
  /** The child session cookie. */
  get value() {
    return this.values[CHILD];
  },
  set value(value: string | undefined) {
    this.values[CHILD] = value;
  },
  get senior() {
    return this.values[SENIOR];
  },
  set senior(value: string | undefined) {
    this.values[SENIOR] = value;
  },
  get(name: string) {
    const value = this.values[name];
    return value === undefined ? undefined : { name, value };
  },
  set(name: string, value: string, options: Options) {
    this.values[name] = options.maxAge === 0 ? undefined : value;
    this.options = options;
  },
  clear() {
    this.values = {};
    this.options = undefined;
  },
};
