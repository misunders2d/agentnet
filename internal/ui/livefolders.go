package ui

import (
	"errors"
	"net/http"
	"os"
	"path/filepath"
	"runtime"
	"sort"
	"strings"
	"unicode"
)

// Folders is implemented where the page runs on the computer whose folders
// it lists (the daemon, never a browser): the folder picker of Connect an
// agent. Creation is a separate, optional capability.
type Folders interface {
	Folders(path string) (FoldersView, error)
}

// FoldersView is one folder's subfolders (hidden ones left out, at most
// MaxFolders), with its parent and the person's home; Roots are the
// drives on Windows.
type FoldersView struct {
	CanCreate bool         `json:"can_create,omitempty"`
	Path      string       `json:"path"`
	Parent    string       `json:"parent,omitempty"`
	Home      string       `json:"home"`
	Roots     []string     `json:"roots,omitempty"`
	Dirs      []FolderView `json:"dirs"`
	Truncated bool         `json:"truncated,omitempty"`
}

// FolderView is one subfolder.
type FolderView struct {
	Name string `json:"name"`
	Path string `json:"path"`
}

// MaxFolders bounds the subfolders one listing shows.
const MaxFolders = 500

// Folders implements Folders: the folder picker of Connect an agent, on the
// computer the daemon runs on. Browsing never creates anything.
func (l *Live) Folders(path string) (FoldersView, error) { return listFolders(path) }

// listFolders lists path's subfolders (the person's home when path is
// empty), hidden ones left out, at most MaxFolders, sorted by name.
func listFolders(path string) (FoldersView, error) {
	home, _ := os.UserHomeDir()
	if path == "" {
		path = home
	}
	if !filepath.IsAbs(path) {
		return FoldersView{}, Refuse("Choose a folder from the list.")
	}
	path = filepath.Clean(path)
	entries, err := os.ReadDir(path)
	if err != nil {
		return FoldersView{}, NotFound("That folder cannot be opened here.")
	}
	v := FoldersView{CanCreate: true, Path: path, Home: home, Roots: driveRoots(), Dirs: []FolderView{}}
	if parent := filepath.Dir(path); parent != path {
		v.Parent = parent
	}
	for _, e := range entries {
		name := e.Name()
		if strings.HasPrefix(name, ".") {
			continue
		}
		full := filepath.Join(path, name)
		if !e.IsDir() {
			if e.Type()&os.ModeSymlink == 0 {
				continue
			}
			if st, err := os.Stat(full); err != nil || !st.IsDir() { // a link to a folder is a folder
				continue
			}
		}
		if len(v.Dirs) == MaxFolders {
			v.Truncated = true
			break
		}
		v.Dirs = append(v.Dirs, FolderView{Name: name, Path: full})
	}
	sort.Slice(v.Dirs, func(i, j int) bool { return strings.ToLower(v.Dirs[i].Name) < strings.ToLower(v.Dirs[j].Name) })
	return v, nil
}

// driveRoots are the drives on Windows (C:\ …); nil elsewhere.
func driveRoots() []string {
	if runtime.GOOS != "windows" {
		return nil
	}
	var out []string
	for c := 'A'; c <= 'Z'; c++ {
		root := string(c) + `:\`
		if _, err := os.Stat(root); err == nil {
			out = append(out, root)
		}
	}
	return out
}

// Only the native computer has a writable picker. The demo's invented
// folder list cannot grant access to the machine hosting the demo.
func (s *Server) createFolder(w http.ResponseWriter, r *http.Request) {
	p, ok := s.p.(interface {
		CreateFolder(path, name string) (FolderView, error)
	})
	if !ok {
		writeErr(w, Refuse("Create folders in the AgentNet app on your computer."))
		return
	}
	var req struct {
		Path string `json:"path"`
		Name string `json:"name"`
	}
	if !readJSON(w, r, &req) {
		return
	}
	folder, err := p.CreateFolder(req.Path, req.Name)
	writeResult(w, folder, err)
}

// CreateFolder adds exactly one visible child to the same absolute directory
// the picker can open. Bind the parent once and never follow an existing child.
func (l *Live) CreateFolder(path, name string) (FolderView, error) {
	if !filepath.IsAbs(path) || filepath.Clean(path) != path {
		return FolderView{}, Refuse("Open the parent folder first.")
	}
	if name == "" || strings.TrimSpace(name) != name || strings.HasPrefix(name, ".") || strings.HasSuffix(name, ".") ||
		!filepath.IsLocal(name) || strings.ContainsAny(name, `/\:*?"<>|`) || strings.IndexFunc(name, unicode.IsControl) >= 0 {
		return FolderView{}, Refuse("Choose one folder name without a leading dot, trailing dot, outer spaces or special characters.")
	}
	root, err := os.OpenRoot(path)
	if err != nil {
		return FolderView{}, folderError(err)
	}
	defer root.Close()
	// Some systems allow a directory handle without read permission.
	dir, err := root.Open(".")
	if err != nil {
		return FolderView{}, folderError(err)
	}
	dir.Close()
	if err := root.Mkdir(name, 0o700); err != nil {
		return FolderView{}, folderError(err)
	}
	return FolderView{Name: name, Path: filepath.Join(path, name)}, nil
}

func folderError(err error) error {
	switch {
	case errors.Is(err, os.ErrExist):
		return Refuse("That name already exists here. Choose another name.")
	case errors.Is(err, os.ErrPermission):
		return Refuse("You don’t have permission to create a folder here. Choose another location.")
	case errors.Is(err, os.ErrNotExist):
		return Refuse("The parent folder is no longer available. Open another folder.")
	default:
		return Refuse("Couldn’t create the folder. Try a shorter name or another location.")
	}
}
