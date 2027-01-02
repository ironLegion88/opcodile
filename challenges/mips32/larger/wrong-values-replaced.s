# fails: a negative number
.text
    li    $t0, 9
    li    $t1, 4
    move  $t2, $t0
    bge   $t0, $t1, done
    move  $t2, $t1
done:
