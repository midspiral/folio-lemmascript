include "../src/core.dfy"

predicate Positive(c: Cell) { c.textClock > 0 && c.doneClock > 0 }
predicate Good(s: seq<Cell>) { forall i :: 0 <= i < |s| ==> Positive(s[i]) }
predicate Unique(s: seq<Cell>)
  decreases |s|
{ |s| == 0 || (!hasId(s[1..], s[0].id) && Unique(s[1..])) }

lemma CellIdempotent(a: Cell)
  ensures mergeCell(a,a) == a
{}
lemma CellCommutative(a: Cell,b: Cell)
  requires a.id == b.id && compatible(a,b)
  ensures mergeCell(a,b) == mergeCell(b,a)
{}
lemma CellAssociative(a: Cell,b: Cell,c: Cell)
  requires a.id == b.id == c.id
  requires compatible(a,b) && compatible(a,c) && compatible(b,c)
  ensures mergeCell(mergeCell(a,b),c) == mergeCell(a,mergeCell(b,c))
{}
lemma CellBottom(a: Cell)
  requires Positive(a) || a == emptyCell(a.id)
  ensures mergeCell(a,emptyCell(a.id)) == a
  ensures mergeCell(emptyCell(a.id),a) == a
{}
lemma CellPositive(a: Cell,b: Cell)
  requires a.id == b.id && Positive(a) && Positive(b)
  ensures Positive(mergeCell(a,b))
{}

lemma LookupFacts(s: seq<Cell>,k:string)
  requires Good(s)
  ensures lookup(s,k).id == k
  ensures Positive(lookup(s,k)) || lookup(s,k) == emptyCell(k)
  ensures !hasId(s,k) ==> lookup(s,k) == emptyCell(k)
  decreases |s|
{
  if |s| > 0 && s[0].id != k { LookupFacts(s[1..],k); }
}
lemma HasUpsert(s:seq<Cell>,c:Cell,k:string)
  ensures hasId(upsert(s,c),k) == (hasId(s,k) || c.id==k)
  decreases |s|
{
  if |s|>0 && s[0].id != c.id { HasUpsert(s[1..],c,k); }
}
lemma GoodUpsert(s:seq<Cell>,c:Cell)
  requires Good(s) && Positive(c)
  ensures Good(upsert(s,c))
  decreases |s|
{
  if |s|>0 {
    if s[0].id == c.id { CellPositive(s[0],c); }
    else { GoodUpsert(s[1..],c); }
  }
}
lemma UniqueUpsert(s:seq<Cell>,c:Cell)
  requires Unique(s)
  ensures Unique(upsert(s,c))
  decreases |s|
{
  if |s|>0 && s[0].id != c.id {
    UniqueUpsert(s[1..],c);
    HasUpsert(s[1..],c,s[0].id);
  }
}
lemma LookupUpsert(s:seq<Cell>,c:Cell,k:string)
  requires Good(s) && Positive(c)
  ensures lookup(upsert(s,c),k) ==
    (if c.id==k then mergeCell(lookup(s,k),c) else lookup(s,k))
  decreases |s|
{
  LookupFacts(s,k);
  if |s|==0 {
    CellBottom(c);
  } else if s[0].id != c.id {
    LookupUpsert(s[1..],c,k);
  }
}
lemma GoodMerge(a:seq<Cell>,b:seq<Cell>)
  requires Good(a) && Good(b)
  ensures Good(merge(a,b))
  decreases |b|
{
  if |b|>0 { GoodMerge(a,b[1..]); GoodUpsert(merge(a,b[1..]),b[0]); }
}
lemma UniqueMerge(a:seq<Cell>,b:seq<Cell>)
  requires Unique(a)
  ensures Unique(merge(a,b))
  decreases |b|
{
  if |b|>0 { UniqueMerge(a,b[1..]); UniqueUpsert(merge(a,b[1..]),b[0]); }
}
lemma HasMerge(a:seq<Cell>,b:seq<Cell>,k:string)
  ensures hasId(merge(a,b),k) == (hasId(a,k) || hasId(b,k))
  decreases |b|
{
  if |b|>0 { HasMerge(a,b[1..],k); HasUpsert(merge(a,b[1..]),b[0],k); }
}
lemma LookupMerge(a:seq<Cell>,b:seq<Cell>,k:string)
  requires Good(a) && Good(b) && Unique(b)
  ensures lookup(merge(a,b),k) == mergeCell(lookup(a,k),lookup(b,k))
  decreases |b|
{
  LookupFacts(a,k);
  LookupFacts(b,k);
  if |b|==0 {
    CellBottom(lookup(a,k));
  } else {
    GoodMerge(a,b[1..]);
    LookupMerge(a,b[1..],k);
    LookupUpsert(merge(a,b[1..]),b[0],k);
    if b[0].id==k {
      LookupFacts(b[1..],k);
      CellBottom(lookup(a,k));
    }
  }
}
lemma MergeIdempotent(a:seq<Cell>,k:string)
  requires Good(a) && Unique(a)
  ensures lookup(merge(a,a),k) == lookup(a,k)
{
  LookupMerge(a,a,k);
  CellIdempotent(lookup(a,k));
}
lemma MergeCommutative(a:seq<Cell>,b:seq<Cell>,k:string)
  requires Good(a) && Good(b) && Unique(a) && Unique(b)
  requires compatible(lookup(a,k),lookup(b,k))
  ensures lookup(merge(a,b),k) == lookup(merge(b,a),k)
{
  LookupMerge(a,b,k); LookupMerge(b,a,k);
  CellCommutative(lookup(a,k),lookup(b,k));
}
lemma MergeAssociative(a:seq<Cell>,b:seq<Cell>,c:seq<Cell>,k:string)
  requires Good(a) && Good(b) && Good(c)
  requires Unique(a) && Unique(b) && Unique(c)
  requires compatible(lookup(a,k),lookup(b,k))
  requires compatible(lookup(a,k),lookup(c,k))
  requires compatible(lookup(b,k),lookup(c,k))
  ensures lookup(merge(merge(a,b),c),k) == lookup(merge(a,merge(b,c)),k)
{
  GoodMerge(a,b); GoodMerge(b,c); UniqueMerge(b,c);
  LookupMerge(a,b,k); LookupMerge(b,c,k);
  LookupMerge(merge(a,b),c,k); LookupMerge(a,merge(b,c),k);
  CellAssociative(lookup(a,k),lookup(b,k),lookup(c,k));
}
lemma NoResurrection(a:seq<Cell>,b:seq<Cell>,k:string)
  requires Good(a) && Good(b) && Unique(b)
  requires lookup(a,k).deleted || lookup(b,k).deleted
  ensures lookup(merge(a,b),k).deleted
{
  LookupMerge(a,b,k);
}
