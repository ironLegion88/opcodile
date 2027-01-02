# fails: a negative number
.text
    li    $t0, 5
    li    $t1, 7
    addu  $a0, $t0, $t1

    li    $v0, 1
    syscall
