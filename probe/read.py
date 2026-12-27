import json,sys
for l in open(sys.argv[1],errors='replace'):
    i=l.find('{"engine')
    if i<0: continue
    try:o=json.JSONDecoder().raw_decode(l[i:])[0]
    except Exception: continue
    b=max(((a.get('frameMaxMs') or 0,a['id'],round(a.get('start') or 0),round(a.get('feedbackMs') or 0)) for a in o.get('actions',[]) if a.get('start',0)<8000),default=None)
    if b: print('  ',o.get('suite'),o.get('requestedViewport',{}).get('width'),'longest pause',round(b[0]),'ms at',b[1],'start',b[2],'feedback',b[3],'ok',o.get('ok'),'put',o.get('probePut'),'before',o.get('probeGaps'))
