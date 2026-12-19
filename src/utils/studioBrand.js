const urlOrLegacyBrand = /(?:[a-z][a-z\d+.-]*:\/\/|mailto:|www\.)[^\s<>"']+|(?<![\p{L}\p{N}_@./-])nuar(?![\p{L}\p{N}_@/-]|\.[\p{L}\p{N}])/giu;

export function updateStudioBrand(text) {
  if (typeof text !== "string") return text;
  return text.replace(urlOrLegacyBrand, (match) => {
    if (match === "NUAR") return "NUARR";
    return match.toLowerCase() === "nuar" ? "Nuarr" : match;
  });
}
