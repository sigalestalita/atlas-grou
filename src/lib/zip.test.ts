import { describe, expect, it } from "vitest";
import { crc32, zipSemCompressao } from "./zip";

const enc = new TextEncoder();

describe("zip sem compressão", () => {
  it("calcula o CRC-32 padrão", () => {
    expect(crc32(enc.encode("hello"))).toBe(0x3610a686);
    expect(crc32(enc.encode(""))).toBe(0);
  });

  it("monta o arquivo com os cabeçalhos, os dados e o diretório central", () => {
    const a = enc.encode("%PDF-um");
    const b = enc.encode("%PDF-dois arquivos");
    const zip = zipSemCompressao([{ nome: "360-ana.pdf", dados: a }, { nome: "360-joão.pdf", dados: b }]);
    const v = new DataView(zip.buffer);
    expect(v.getUint32(0, true)).toBe(0x04034b50);
    // Fim do diretório central: 22 bytes no final, com o número de arquivos.
    const fim = zip.length - 22;
    expect(v.getUint32(fim, true)).toBe(0x06054b50);
    expect(v.getUint16(fim + 10, true)).toBe(2);
    const inicioCentral = v.getUint32(fim + 16, true);
    expect(v.getUint32(inicioCentral, true)).toBe(0x02014b50);
    // Os dados de cada arquivo estão lá, sem alteração.
    const texto = new TextDecoder().decode(zip);
    expect(texto).toContain("%PDF-um");
    expect(texto).toContain("%PDF-dois arquivos");
    expect(texto).toContain("360-joão.pdf");
    // CRC do primeiro arquivo no cabeçalho local.
    expect(v.getUint32(14, true)).toBe(crc32(a));
  });
});
