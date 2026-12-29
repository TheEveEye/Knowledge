// Four physical pages with distinct headings and two shorter lines of body
// text each. Keep streams ASCII so character and PDF byte offsets agree.
export const harbors = ["Alder", "Birch", "Cedar", "Dogwood"];
export function harborPDF() {
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [4 0 R 6 0 R 8 0 R 10 0 R] /Count 4 /MediaBox [0 0 612 792] /Resources << /Font << /F 3 0 R >> >> >>",
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
  ];
  for (const name of harbors) {
    const stream = `BT /F 20 Tf 60 700 Td (${name} harbor) Tj
      /F 12 Tf 0 -36 Td (Waves at ${name} reached the pier.) Tj
      0 -24 Td (The ${name} ferry stayed in port.) Tj ET`;
    objects.push(`<< /Type /Page /Parent 2 0 R /Contents ${objects.length + 2} 0 R >>`,
      `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`);
  }
  let pdf = "%PDF-1.4\n", xref = "xref\n0 12\n0000000000 65535 f \n";
  for (const [i, object] of objects.entries()) {
    xref += String(pdf.length).padStart(10, "0") + " 00000 n \n";
    pdf += (i + 1) + " 0 obj\n" + object + "\nendobj\n";
  }
  return Buffer.from(pdf + xref + "trailer\n<< /Size 12 /Root 1 0 R >>\nstartxref\n" + pdf.length + "\n%%EOF");
}
