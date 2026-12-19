"""Check seed files without a database. IDs are unique within each collection."""
import json
import re
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1] / "content"


def unique_fields(pairs):
    obj = dict(pairs)
    if len(obj) != len(pairs):
        raise ValueError("campo JSON repetido")
    return obj


def reject_constant(value):
    raise ValueError(f"número inválido {value}")


def filled(value):
    return isinstance(value, str) and bool(value.strip())


def strings(items):
    return isinstance(items, list) and all(map(filled, items))



# Counts follow the topic order in the editorial plan. Closed books are separate.
WAVE = {
    "CE": ([6, 2, 12, 20, 21, 22, 23, 24, 25, 26], [4,4,3,4,3,4,4,3,3,3], [4,4,3,3,3,3,4,3,3,3]),
    "PS": ([1, 2, 7, 9, 10, 11, 12, 13, 14], [4,4,4,3,4,4,3,4,3], [3,4,4,3,3,4,3,3,3]),
    "LP": ([2, 3, 5, 8], [4,4,6,4], [3,3,5,4]),
}


def check_wave(kind, batch):
    index = {"questions": 1, "flashcards": 2}.get(kind)
    expected = {f"{disc}-{num:02}": (spec[index][i] if index else 1)
                for disc, spec in WAVE.items() for i, num in enumerate(spec[0])}
    errors = []
    for item in batch:
        if not isinstance(item, dict):
            continue
        key = item.get("id", "")
        topic = str(item.get("topic_id") if index else key)
        expected[topic] = expected.get(topic, 0) - 1
        if kind == "topics":
            if (not filled(item.get("summary_md")) or not strings(item.get("key_points"))
                    or not 5 <= len(item["key_points"]) <= 8 or not strings(item.get("vunesp_traps"))
                    or not 3 <= len(item["vunesp_traps"]) <= 5 or not strings(item.get("legal_refs"))
                    or not item["legal_refs"] or not isinstance(item.get("quick_tables"), list)
                    or len(item["quick_tables"]) != (2 if key in ("CE-02", "LP-05") else 1)):
                errors.append(f"{key}: ficha incompleta")
        if kind == "questions":
            if not re.fullmatch(r"(CE|PS|LP)-2[0-9]{2}", str(key)) or str(key).endswith("200"):
                errors.append(f"{key}: faixa de IDs incorreta")
        if kind == "flashcards":
            if (not str(key).startswith("FC2-" + topic + "-")
                    or not all(filled(item.get(k)) for k in ("front", "back", "hint"))):
                errors.append(f"{key}: flashcard inválido")
    errors.extend(f"{kind}: contagem incorreta em {k}" for k, delta in expected.items() if delta)
    return errors


def validate(root=ROOT):
    errors, warnings, topics = [], [], set()
    for kind in ("topics", "questions", "flashcards"):
        paths = sorted((root / kind).glob("*.json"))
        if not paths:
            errors.append(f"{kind}: nenhum arquivo")
        data, catalog = [], {}
        for path in paths:
            try:
                batch = json.loads(path.read_text(encoding="utf8"), object_pairs_hook=unique_fields,
                                   parse_constant=reject_constant)
                if not isinstance(batch, list) or not batch:
                    raise ValueError("esperada lista não vazia")
            except (OSError, ValueError) as exc:
                errors.append(f"{path}: {exc}")
                continue
            if path.stem == "onda2_" + kind:
                errors.extend(check_wave(kind, batch))
            local = set()
            for number, item in enumerate(batch, 1):
                if not isinstance(item, dict) or not filled(item.get("id")):
                    errors.append(f"{path.name} #{number}: ID inválido")
                    continue
                key = item["id"]
                if key in local:
                    errors.append(f"{path.name}: ID duplicado {key}")
                local.add(key)
                if kind == "topics":
                    prev = catalog.get(key)
                    if prev:
                        if filled(prev.get("summary_md")) == filled(item.get("summary_md")):
                            errors.append(f"fichas conflitantes {key}")
                        if not filled(item.get("summary_md")):
                            continue
                    catalog[key] = item
                else:
                    data.append(item)
                if kind == "questions":
                    exam = re.fullmatch(r"simulado_fechado_([123])", path.stem)
                    if exam:
                        disc = "LP" if number <= 15 else "PS" if number <= 25 else "CE"
                        if (len(batch) != 50 or item.get("discipline") != disc
                                or item.get("source") != path.stem or item.get("active") is not True
                                or key != f"SIM{exam[1]}-{number:02d}"):
                            errors.append(f"{key}: caderno fora do espelho")
                    elif str(item.get("source")).startswith("simulado_fechado_") or key.startswith("SIM"):
                        errors.append(f"{key}: questão reservada fora do caderno")
                    if path.stem == "onda2_questions" or exam:
                        if (not all(filled(item.get(k)) for k in ("stem", "explanation", "legal_ref"))
                                or not str(item.get("topic_id")).startswith(str(item.get("discipline")) + "-")
                                or item.get("difficulty") not in (1, 2, 3)):
                            errors.append(f"{key}: metadados incompletos")
                        if item.get("discipline") == "LP" and not filled(item.get("context_text")):
                            errors.append(f"{key}: texto ausente")
        if kind == "topics":
            data = list(catalog.values())
        ids = set()
        for index, item in enumerate(data):
            label = f"{kind}[{index}]"
            if not isinstance(item, dict) or not filled(item.get("id")):
                errors.append(f"{label}: objeto sem ID válido")
                continue
            key = item["id"]
            label += f" {key}"
            if key in ids:
                errors.append(f"{label}: ID duplicado")
            ids.add(key)
            if kind == "topics":
                topics.add(key)
                tables = item.get("quick_tables")
                if not isinstance(tables, list):
                    errors.append(f"{label}: quick_tables inválido")
                    continue
                for table in tables:
                    if not (isinstance(table, dict) and filled(table.get("title"))
                            and strings(table.get("headers")) and table["headers"]
                            and isinstance(table.get("rows"), list) and table["rows"]
                            and all(strings(row) and len(row) == len(table["headers"])
                                    for row in table["rows"])):
                        errors.append(f"{label}: tabela inválida")
            elif not filled(item.get("topic_id")) or item["topic_id"] not in topics:
                errors.append(f"{label}: topic_id inválido")
            if kind == "questions":
                opts = item.get("options")
                if not strings(opts) or len(opts) != 5 or len(set(opts)) != 5:
                    errors.append(f"{label}: esperadas cinco alternativas distintas")
                answer = item.get("correct_index")
                if type(answer) is not int or not 0 <= answer <= 4:
                    errors.append(f"{label}: correct_index inválido")
            for field, value in item.items():
                for line in re.split(r'[.!?;"\n]', json.dumps(value, ensure_ascii=False)):
                    if re.search(r"\b(?:358\s*/\s*(?:20)?09|543\s*/\s*(?:20)?17)\b", line) and not re.search(
                            r"revog|substitu[ií]|anterior|históric|sem vigência", line, re.I):
                        warnings.append(f"{label}.{field}: verificar norma revogada do COFEN")
        print(kind, len(data))
    return errors, warnings


if __name__ == "__main__":
    errors, warnings = validate()
    for message in errors + warnings:
        print(message)
    print(f"{len(errors)} erros, {len(warnings)} alertas")
    raise SystemExit(bool(errors or warnings))
