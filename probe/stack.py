# Main thread of a `sample` report: time per named frame (inclusive), heaviest first.
import sys,re,collections
t=open(sys.argv[1],errors='replace').read().split('Call graph:')
if len(t)<2: print('  no graph'); sys.exit()
g=t[1].split('Total number in stack')[0].split('\n')
main=[];on=False
for l in g:
    m=re.match(r'^ {4}(\d+) (Thread_\S+.*)',l)
    if m: on='main' in l.lower() or not main and not on; 
    if on: main.append(l)
inc=collections.Counter();stack=[];total=0;leaf=collections.Counter()
rows=[]
for l in main:
    m=re.match(r'^([ +!:|]*)(\d+) (.+?)(?:  \(in ([^)]+)\))?(?:  .*)?$',l)
    if m: rows.append((len(m.group(1)),int(m.group(2)),m.group(3)[:150],m.group(4) or ''))
for i,(d,n,name,lib) in enumerate(rows):
    while stack and stack[-1][0]>=d: stack.pop()
    if (name,lib) not in [s[1] for s in stack]: inc[(name,lib)]+=n
    stack.append((d,(name,lib)))
    kids=0
    for (d2,n2,_,_) in rows[i+1:]:
        if d2<=d: break
        if d2==min(x[0] for x in rows[i+1:i+2]): kids+=n2
    leaf[(name,lib)]+=max(0,n-kids)
print('  rows',len(rows),'top',rows[0] if rows else '')
for (k,n) in inc.most_common(90): print('  incl',n,k[1],k[0])
for (k,n) in leaf.most_common(25): print('  self',n,k[1],k[0])
# The other threads: what the graphics queue is busy with.
cur=None;th=collections.OrderedDict()
for l in g:
    m=re.match(r'^ {4}(\d+) (Thread_\S+.*)',l)
    if m: cur=l.strip()[:120];th[cur]=collections.Counter();continue
    m=re.match(r'^([ +!:|]*)(\d+) (.+?)(?:  \(in ([^)]+)\))?(?:  .*)?$',l)
    if m and cur: th[cur][(m.group(4) or '',m.group(3)[:140])]=max(th[cur][(m.group(4) or '',m.group(3)[:140])],int(m.group(2)))
for k,c in th.items():
    hot=[(n,x) for x,n in c.most_common() if re.search(r'Metal|MTL|CA::|CG|IOSurface|ompil|hader|AGX|ender::|OGL|xpc_|IOGPU|Paravirt',x[0]+x[1])]
    if hot and hot[0][0]>=40 and 'Main Thread' not in k:
        print('  THREAD',k)
        for n,x in hot[:45]: print('    ',n,x[0],x[1])
