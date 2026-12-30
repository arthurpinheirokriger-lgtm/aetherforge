"""Núcleo do AetherForge fora do navegador.

A versão nova só fica se a nota geral sobe e nem os itens antigos nem os novos pioram.
Áudio e visão são texto que descreve a mídia: não há arquivo nem treino multimodal.
"""

import json
import re

WORDS = ["marte", "atlas", "nexo", "bruma", "cifra", "delta", "orbe", "vela"]
LINES = [
    "céu limpo hoje",
    "mar alto sem vento",
    "pedra firme na margem",
    "livro aberto na mesa",
    "luz baixa no cais",
    "campo seco ao norte",
    "rua quieta de noite",
    "mapa antigo da costa",
]

LESSONS = [
    ("soma", re.compile(r"^Soma de (\d+) e (\d+)\?$"), lambda a, b: f"A soma de {int(a)} e {int(b)} é {int(a) + int(b)}."),
    ("subtracao", re.compile(r"^Diferença de (\d+) e (\d+)\?$"), lambda a, b: f"A diferença de {int(a)} e {int(b)} é {int(a) - int(b)}."),
    ("paridade", re.compile(r"^Paridade de (\d+)\?$"), lambda n: f"{int(n)} é {'par' if int(n) % 2 == 0 else 'ímpar'}."),
    ("leitura", re.compile(r"^Última palavra: (.+)$"), lambda text: f"A última palavra é {text.split()[-1]}."),
    ("codigo", re.compile(r"^Saída de add\((\d+), (\d+)\)\?$"), lambda a, b: f"A função add soma {int(a) + int(b)}."),
    ("inversao", re.compile(r"^Inverta: ([a-z]+)\.$"), lambda word: f"{word} ao contrário é {word[::-1]}."),
    ("audio", re.compile(r'^Ouviu: "([a-z]+)"\?$'), lambda word: f"A palavra ouvida é {word}."),
    ("visao", re.compile(r"^Viu: (\d+) círculos\?$"), lambda n: "A figura mostra 1 círculo." if int(n) == 1 else f"A figura mostra {int(n)} círculos."),
    ("soma3", re.compile(r"^Soma de (\d+), (\d+) e (\d+)\?$"), lambda a, b, c: f"A soma de {int(a)}, {int(b)} e {int(c)} é {int(a) + int(b) + int(c)}."),
    ("dobro", re.compile(r"^O dobro de (\d+)\?$"), lambda n: f"O dobro de {int(n)} é {int(n) * 2}."),
    ("faltam", re.compile(r"^Quanto falta de (\d+) para (\d+)\?$"), lambda a, b: f"De {int(a)} para {int(b)} faltam {int(b) - int(a)}."),
    ("maior", re.compile(r"^Qual é maior, (\d+) ou (\d+)\?$"), lambda a, b: "Os dois são iguais." if int(a) == int(b) else f"O maior é {max(int(a), int(b))}."),
    ("depois", re.compile(r"^O que vem depois de (\d+)\?$"), lambda n: f"Depois de {int(n)} vem {int(n) + 1}."),
    ("diagrama", re.compile(r"^Diagrama: (\d+) \+ (\d+)\?$"), lambda a, b: f"O diagrama soma {int(a)} e {int(b)} e dá {int(a) + int(b)}."),
    ("historia", re.compile(r"^Trecho: ([A-Za-z]+) foi (no|na) ([a-z]+)\. ([A-Za-z]+) ([^.]+)\. (Quem\?|Onde\?|Escreva o que houve\.)$"), lambda who, prep, place, who2, did, ask: (
        f"A história fala de {who}." if ask == "Quem?" else f"A história acontece {prep} {place}." if ask == "Onde?" else f"{who} {did} {prep} {place}."
    ) if who == who2 else "não sei"),
]


def prompt_for(skill, n):
    a = 3 + ((n * 5) % 40)
    b = 1 + ((n * 3) % 17)
    if skill == "soma":
        return f"Soma de {a} e {b}?"
    if skill == "subtracao":
        return f"Diferença de {a + b} e {b}?"
    if skill == "paridade":
        return f"Paridade de {a + n}?"
    if skill == "leitura":
        return f"Última palavra: {LINES[n % len(LINES)]}"
    if skill == "codigo":
        return f"Saída de add({a}, {b})?"
    if skill == "audio":
        return f'Ouviu: "{WORDS[n % len(WORDS)]}"?'
    if skill == "visao":
        return f"Viu: {1 + (n % 6)} círculos?"
    if skill == "soma3":
        return f"Soma de {a + 40}, {b + 25} e {4 + (n % 18)}?"
    if skill == "dobro":
        return f"O dobro de {a + 50}?"
    if skill == "faltam":
        low = 20 + (n % 40)
        return f"Quanto falta de {low} para {low + 30 + (n % 50)}?"
    if skill == "maior":
        left = 2 + (n % 14)
        right = left + 1 + (n % 6)
        return f"Qual é maior, {left} ou {right}?" if n % 2 == 0 else f"Qual é maior, {right} ou {left}?"
    if skill == "depois":
        return f"O que vem depois de {2 + (n % 20)}?"
    if skill == "diagrama":
        return f"Diagrama: {1 + (n % 9)} + {1 + ((n * 3) % 9)}?"
    if skill == "historia":
        tales = [
            ("Lina", "achou uma concha", "no cais"),
            ("Nuno", "guardou a chave", "no bolso"),
            ("Vera", "abriu o mapa", "na mesa"),
            ("Caio", "acendeu o farol", "na ponta"),
            ("Bia", "fechou o livro", "na rede"),
            ("Teo", "soltou o barco", "na margem"),
            ("Ivo", "seguiu a trilha", "no bosque"),
            ("Rui", "apagou a vela", "na cabine"),
        ]
        who, did, where = tales[n % len(tales)]
        ask = ["Quem?", "Onde?", "Escreva o que houve."][n % 3]
        return f"Trecho: {who} foi {where}. {who} {did}. {ask}"
    return f"Inverta: {WORDS[n % len(WORDS)]}."


def reply(skills, prompt):
    known = set(skills)
    for name, pattern, solve in LESSONS:
        if name not in known:
            continue
        found = pattern.match(prompt)
        if found:
            return solve(*found.groups())
    return "não sei"


def truth(prompt):
    return reply([name for name, *_ in LESSONS], prompt)


def grade(skills, prompts):
    if not prompts:
        return 0.0
    hit = sum(reply(skills, prompt) == truth(prompt) for prompt in prompts)
    return hit / len(prompts)


def accept(retained_before, retained_after, novel_before, novel_after, overall_before, overall_after):
    keeps = retained_after + 1e-9 >= retained_before
    learns = novel_after + 1e-9 >= novel_before
    rises = overall_after > overall_before + 1e-9
    return keeps and learns and rises


def main():
    skills = []
    items = [prompt_for(name, n) for name, *_ in LESSONS for n in range(5)]
    print(json.dumps({"versao": 0, "nivel": 0, "aceito": False}, ensure_ascii=False))
    for name, *_ in LESSONS:
        added = [prompt_for(name, 20 + (len(skills) + 1) * 8 + index) for index in range(2)]
        trial = skills + [name]
        probe = items + added
        split = {
            "retido_antes": grade(skills, items),
            "retido_depois": grade(trial, items),
            "novo_antes": grade(skills, added),
            "novo_depois": grade(trial, added),
            "antes": grade(skills, probe),
            "depois": grade(trial, probe),
        }
        ok = accept(split["retido_antes"], split["retido_depois"], split["novo_antes"], split["novo_depois"], split["antes"], split["depois"])
        if ok:
            skills = trial
            items = probe
        row = {"versao": len(skills), "licao": name, "aceito": ok}
        row.update({key: round(value, 3) for key, value in split.items()})
        print(json.dumps(row, ensure_ascii=False))
        if not ok:
            break
    else:
        print(json.dumps({"parou": True, "motivo": "O exame não achou falha nova."}, ensure_ascii=False))


if __name__ == "__main__":
    main()
