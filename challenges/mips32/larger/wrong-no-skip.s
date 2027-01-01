# fails: the second is larger
.text
    bge   $t0, $t1, first
    move  $t2, $t1
first:
    move  $t2, $t0
