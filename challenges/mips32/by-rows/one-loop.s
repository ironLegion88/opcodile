.text
sum:
    move  $v0, $zero
    mul   $t0, $a1, $a2       # all words
next:
    lw    $t1, 0($a0)
    addiu $t0, $t0, -1
    addiu $a0, $a0, 4
    addu  $v0, $v0, $t1
    bgtz  $t0, next
    jr    $ra
