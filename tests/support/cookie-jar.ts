type Options = {
  httpOnly?: boolean;
  secure?: boolean;
  sameSite?: string;
  path?: string;
  maxAge?: number;
};

/** Stands in for next/headers cookies(), which only exists inside a running Next server. */
export const jar = {
  value: undefined as string | undefined,
  options: undefined as Options | undefined,
  get(name: string) {
    return this.value === undefined ? undefined : { name, value: this.value };
  },
  set(_name: string, value: string, options: Options) {
    this.value = options.maxAge === 0 ? undefined : value;
    this.options = options;
  },
  clear() {
    this.value = undefined;
    this.options = undefined;
  },
};
