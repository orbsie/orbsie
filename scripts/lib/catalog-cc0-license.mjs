export function hasCatalogCc0License(bytes) {
  const text = bytes.toString("utf8");
  return (
    /Creative Commons Zero[^\r\n]*CC0/i.test(text) ||
    /^Creative Commons Legal Code\s+CC0 1\.0 Universal\b/.test(text) ||
    /(?:^|\n)License:\r?\nCC0 1\.0 Universal \(CC0 1\.0\)[ \t]*\r?\nPublic Domain Dedication\r?\nhttps:\/\/creativecommons\.org\/publicdomain\/zero\/1\.0\/(?:\r?\n|$)/.test(
      text,
    ) ||
    (/\bCC0 1\.0 Universal \(Public Domain Dedication\)(?:\r?\n|$)/.test(
      text,
    ) &&
      /https:\/\/creativecommons\.org\/publicdomain\/zero\/1\.0\//.test(text))
  );
}
