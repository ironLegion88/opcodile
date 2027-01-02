# fails: with a negative number
.text
    li    $t0, 5
    li    $t1, 7
    li    $t2, 30
    addu  $t3, $t0, $t1
    addu  $t3, $t3, $t2
