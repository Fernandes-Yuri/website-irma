package db

import (
	"os"
	"path/filepath"
	"testing"
)

func TestSheetOverridesPlaceholder(t *testing.T) {
	dir := t.TempDir()
	if err := os.Mkdir(filepath.Join(dir, "topics"), 0700); err != nil {
		t.Fatal(err)
	}
	load := func() ([]seedTopic, error) {
		return readBatch(dir, "topics", func(x seedTopic) (string, bool) {
			return x.ID, x.SummaryMD != ""
		})
	}
	write := func(name, data string) {
		if err := os.WriteFile(filepath.Join(dir, "topics", name+".json"), []byte(data), 0600); err != nil {
			t.Fatal(err)
		}
	}
	write("topics", `[{"id":"CE-02"}]`)
	write("onda2", `[{"id":"CE-02","summary_md":"ficha"}]`)
	got, err := load()
	if err != nil || len(got) != 1 || got[0].SummaryMD != "ficha" {
		t.Fatal(got, err)
	}
	write("z", `[{"id":"CE-02","summary_md":"outra"}]`)
	if _, err := load(); err == nil {
		t.Fatal("accepted conflicting sheets")
	}
}
