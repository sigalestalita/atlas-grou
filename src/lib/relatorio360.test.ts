import { describe, expect, it } from "vitest";
import {
  desvioPadrao, distribuicao, leituraDaDiferenca, personalizar, rotuloDaEscala, temaDaPergunta, textoDaLeitura,
} from "./relatorio360";
import type { Evaluatee } from "./use360";

const escala = { min: 1, max: 5, labels: ["Não atende", "Atende minimamente", "Atende parcialmente", "Atende plenamente", "Supera o esperado"] };

describe("relatório 360: regras de leitura", () => {
  it("troca {avaliado} pelo primeiro nome", () => {
    expect(personalizar("Quais são os talentos de {avaliado} na liderança?", "Ana Paula Souza"))
      .toBe("Quais são os talentos de Ana na liderança?");
    expect(personalizar("O que { avaliada } pode melhorar?", "Bia Lima")).toBe("O que Bia pode melhorar?");
  });

  it("dá o rótulo da escala pela nota arredondada", () => {
    expect(rotuloDaEscala(4, escala)).toBe("Atende plenamente");
    expect(rotuloDaEscala(4.36, escala)).toBe("Atende plenamente");
    expect(rotuloDaEscala(4.6, escala)).toBe("Supera o esperado");
    expect(rotuloDaEscala(null, escala)).toBeNull();
  });

  it("separa perguntas de forças e de desenvolvimento", () => {
    expect(temaDaPergunta("Na sua visão quais são os maiores talentos de Ana na liderança e gestão da pasta?")).toBe("forcas");
    expect(temaDaPergunta("Na sua visão, quais são as suas maiores fortalezas e potencialidades na liderança?")).toBe("forcas");
    expect(temaDaPergunta("Quais são as oportunidades de melhoria que você acredita que Ana pudesse intervir?")).toBe("desenvolvimento");
    expect(temaDaPergunta("E quais são as suas oportunidades de melhorias neste papel?")).toBe("desenvolvimento");
    expect(temaDaPergunta("Algum comentário final?")).toBe("outros");
  });

  it("lê a diferença entre autoavaliação e pares", () => {
    expect(leituraDaDiferenca(0)).toBe("alinhado");
    expect(leituraDaDiferenca(0.2)).toBe("alinhado");
    expect(leituraDaDiferenca(1)).toBe("acima");
    expect(leituraDaDiferenca(-0.67)).toBe("abaixo");
    expect(leituraDaDiferenca(null)).toBeNull();
  });

  it("conta as notas por ponto da escala", () => {
    expect(distribuicao([4, 4, 5, 4, 3, 4], escala)).toEqual([0, 0, 1, 4, 1]);
    expect(desvioPadrao([4, 4, 4])).toBe(0);
    expect(desvioPadrao([4])).toBeNull();
  });

  it("escreve a leitura com a média, a diferença e o grupo", () => {
    const p: Evaluatee = {
      name: "Ana Souza", role: "Diretora", peerAvg: 4, peerScore: 75, peers: 6, expectedPeers: 6,
      selfRating: 5, gap: 1, peerTexts: [], selfTexts: [], peerRatings: [4, 4, 5, 4, 3, 4],
    };
    const t = textoDaLeitura(p, 4.36, escala).join(" ");
    expect(t).toContain("Ana recebeu 4,00");
    expect(t).toContain("“Atende plenamente”");
    expect(t).toContain("1,00 ponto acima da média dos pares");
    expect(t).toContain("0,36 abaixo");
  });
});
