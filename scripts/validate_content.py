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


def validate(root=ROOT):
    errors, warnings, topics = [], [], set()
    for kind in ("topics", "questions", "flashcards"):
        path = root / kind / f"{kind}.json"
        try:
            data = json.loads(path.read_text(encoding="utf8"), object_pairs_hook=unique_fields,
                              parse_constant=reject_constant)
            if not isinstance(data, list) or not data:
                raise ValueError("esperada lista não vazia")
        except (OSError, ValueError) as exc:
            errors.append(f"{path}: {exc}")
            continue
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
                    if re.search(r"\b358\s*/\s*(?:20)?09\b", line) and not re.search(
                            r"revog|substitu[ií]|anterior|históric|sem vigência", line, re.I):
                        warnings.append(f"{label}.{field}: verificar COFEN 358/2009 (revogada)")
        print(kind, len(data))
    return errors, warnings


if __name__ == "__main__":
    errors, warnings = validate()
    for message in errors + warnings:
        print(message)
    print(f"{len(errors)} erros, {len(warnings)} alertas")
    raise SystemExit(bool(errors or warnings))
